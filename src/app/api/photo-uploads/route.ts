import { createHash } from "node:crypto";
import { limitRequest } from "@/server/rate-limit";
import { optimizeBusinessImage } from "@/features/business-photos/optimize";
import { NextResponse } from "next/server";
import { invalidatePublicCatalog } from "@/features/tenancy/api/catalog-invalidation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentProfile } from "@/server/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server-client";
import { businessPhotos } from "@/features/business-photos/server";
import { MAX_PHOTO_BYTES, validateBusinessPhoto } from "@/features/business-photos/types";
import { BusinessPhotoValidationError, safeOriginalImageFilename, validateBusinessImageUpload } from "@/features/business-photos/validate";
import { photoObjectKey, photoStagingKey, signPhotoTicket, verifyPhotoTicket, type PhotoTicket } from "@/features/business-photos/upload-ticket";
import { createPhotoStagingUrl, deleteR2Object, deleteStagedPhoto, finalizedPhotoMatches, putValidatedPhoto, readStagedPhoto } from "@/lib/r2/client";

export const runtime = "nodejs";
export const maxDuration = 60;
const initSchema = z.object({
  operation: z.literal("init"), uploadId: z.string().uuid(), kind: z.enum(["business", "service"]), targetId: z.string().uuid(),
  action: z.enum(["add", "replace", "add_cover", "replace_cover"]).default("add"), photoId: z.string().uuid().optional(),
  name: z.string().min(1).max(255), type: z.enum(["image/jpeg", "image/png", "image/webp"]),
  size: z.number().int().positive().max(MAX_PHOTO_BYTES), sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
const inputSchema = z.discriminatedUnion("operation", [initSchema, z.object({ operation: z.literal("complete"), ticket: z.string().max(4096) }), z.object({ operation: z.literal("cancel"), uploadId: z.string().uuid() })]);
class UploadError extends Error { constructor(message: string, readonly status = 400) { super(message); } }

async function readMetadata(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) throw new UploadError("Send upload metadata as JSON.", 415);
  const reader = request.body?.getReader();
  if (!reader) throw new UploadError("Upload details are required.");
  const chunks: Uint8Array[] = []; let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      bytes += value.byteLength;
      if (bytes > 8192) throw new UploadError("Upload metadata is too large.", 413);
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  try { return inputSchema.parse(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
  catch { throw new UploadError("Invalid upload details or image size."); }
}

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return NextResponse.json({ error: "Request origin is not allowed." }, { status: 403 });
  const requestId = crypto.randomUUID(); let stage = "authorization";
  let failPending: (() => Promise<void>) | undefined;
  try {
    const current = await getCurrentProfile();
    if (!current?.user.email_confirmed_at || current.profile?.role !== "provider") throw new UploadError("Sign in with a verified provider account.", 403);
    const blocked = await limitRequest("photo", current.user.id);
    if (blocked) return blocked;
    const supabase = await createSupabaseServerClient();
    const input = await readMetadata(request);
    if (input.operation === "cancel") {
      // The status predicate makes cancellation a no-op after a successful commit.
      const { data, error } = await supabase.rpc("cancel_photo_upload", { p_id: input.uploadId });
      if (error) throw error;
      const cancelled = data?.[0];
      if (cancelled?.upload_sha256) await deleteStagedPhoto(`pending/${current.user.id}/${cancelled.id}/${cancelled.upload_sha256}`).catch(() => {});
      return NextResponse.json({ cancelled: true });
    }
    let ticket: PhotoTicket;
    if (input.operation === "init") {
      const invalid = validateBusinessPhoto(input); if (invalid) throw new UploadError(invalid);
      if (input.kind === "service" && (input.action !== "add" || input.photoId)) throw new UploadError("Invalid service photo action.");
      if (["replace", "replace_cover"].includes(input.action) !== Boolean(input.photoId)) throw new UploadError("Select the photo being replaced.");
      ticket = { id: input.uploadId, ownerId: current.user.id, kind: input.kind, targetId: input.targetId,
        action: input.action, photoId: input.photoId, name: safeOriginalImageFilename(input.name, input.type),
        type: input.type, size: input.size, sha256: input.sha256, expires: Date.now() + 10 * 60_000 };
    } else {
      try { ticket = verifyPhotoTicket(input.ticket); } catch { throw new UploadError("Upload ticket is invalid or expired. Retry this image."); }
    }
    if (ticket.ownerId !== current.user.id) throw new UploadError("Upload access denied.", 403);
    if (ticket.size > MAX_PHOTO_BYTES) throw new UploadError("This image exceeds the current upload limit.");
    let businessId = ticket.targetId;
    if (ticket.kind === "service") {
      const { data, error } = await supabase.from("business_services").select("business_id").eq("id", ticket.targetId).maybeSingle();
      if (error) throw error;
      if (!data) throw new UploadError("Service not found.", 404);
      businessId = data.business_id;
    }
    const { data: business, error: businessError } = await supabase.from("businesses").select("id, slug, cover_photo_path")
      .eq("id", businessId).eq("owner_id", current.user.id).maybeSingle();
    if (businessError) throw businessError;
    if (!business) throw new UploadError("Business not found or access denied.", 403);
    let key = photoObjectKey(ticket);
    let finalType = ticket.type, finalSize = ticket.size, finalName = ticket.name;
    const stagingKey = photoStagingKey(ticket);
    if (input.operation === "init") {
      stage = "configuration";
      const uploadUrl = await createPhotoStagingUrl(stagingKey, ticket.type, ticket.size);
      stage = "reservation";
      const { data: reservationStatus, error } = await supabase.rpc("reserve_photo_upload", {
        p_id: ticket.id, p_kind: ticket.kind, p_target_id: ticket.targetId, p_action: ticket.action, p_photo_id: ticket.photoId ?? null,
        p_filename: ticket.name, p_content_type: ticket.type, p_byte_size: ticket.size, p_sha256: ticket.sha256,
      });
      if (error) {
        if (/rate limit/i.test(error.message)) throw new UploadError("Upload limit reached. Wait before trying more images.", 429);
        if (error.code === "P0001") throw new UploadError("This upload cannot be reserved. Refresh the gallery and try again.", 409);
        throw error;
      }
      stage = "storage";
      // Source and final format can differ. Completion reconciles committed rows.
      const uploaded = reservationStatus === "active";
      return NextResponse.json({ ticket: signPhotoTicket(ticket), uploadUrl, uploaded }, { headers: { "Cache-Control": "no-store" } });
    }
    stage = "reservation";
    const { data: reservation, error: reservationError } = await supabase.from("media_assets")
      .select("id, object_key, status, upload_sha256, byte_size, content_type, original_filename, upload_source_type, upload_source_size, upload_source_filename, upload_action, upload_photo_id")
      .eq("id", ticket.id).eq("owner_id", current.user.id).maybeSingle();
    if (reservationError) throw reservationError;
    if (!reservation || !["pending", "active"].includes(reservation.status)
      || ![key, photoObjectKey({ ...ticket, type: "image/webp" })].includes(reservation.object_key)
      || reservation.upload_sha256 !== ticket.sha256 || Number(reservation.upload_source_size ?? reservation.byte_size) !== ticket.size
      || (reservation.upload_source_type ?? reservation.content_type) !== ticket.type || reservation.upload_action !== ticket.action
      || (reservation.upload_photo_id ?? undefined) !== ticket.photoId) throw new UploadError("Upload reservation is missing or has changed.", 409);
    stage = "validation";
    failPending = async () => {
      const { error } = await supabase.rpc("cancel_photo_upload", { p_id: ticket.id });
      if (error) throw error;
      await deleteStagedPhoto(stagingKey);
    };
    if (reservation.status === "active") {
      key = reservation.object_key;
      finalType = reservation.content_type;
      finalSize = Number(reservation.byte_size);
      finalName = reservation.original_filename;
    } else {
      const { error: quotaError } = await supabase.rpc("consume_photo_upload_quota", { p_phase: "validate" });
      if (quotaError) {
        if (/rate limit/i.test(quotaError.message)) throw new UploadError("Image validation limit reached. Wait before retrying.", 429);
        throw quotaError;
      }
      const bytes = await readStagedPhoto(stagingKey, ticket.size);
      if (createHash("sha256").update(bytes).digest("hex") !== ticket.sha256) throw new UploadError("The uploaded image does not match the selected file. Retry it.");
      // Reservations made before migration 0032 finish in their original format.
      const optimized = reservation.upload_source_type
        ? await optimizeBusinessImage(bytes, ticket.name, ticket.type)
        : { ...await validateBusinessImageUpload(bytes, ticket.name, ticket.type), bytes };
      finalType = optimized.contentType;
      finalSize = optimized.bytes.byteLength;
      finalName = optimized.filename;
      key = photoObjectKey({ ...ticket, type: finalType });
      stage = "storage";
      const finalHash = createHash("sha256").update(optimized.bytes).digest("hex");
      if (!(await finalizedPhotoMatches(key, finalSize, finalHash))) {
        await putValidatedPhoto(key, optimized.bytes, finalType, finalHash);
      }
    }
    stage = "metadata";
    const { data: oldKey, error } = await supabase.rpc("finish_optimized_photo_upload", {
      p_id: ticket.id, p_content_type: finalType, p_byte_size: finalSize,
    });
    if (error) {
      if (error.code === "P0001") throw new UploadError("The gallery changed. Refresh it before retrying this upload.", 409);
      // Retain the validated object when commit outcome is unknown; retries reconcile.
      throw error;
    }
    await deleteStagedPhoto(stagingKey).catch(() => console.warn("Photo staging cleanup pending", { requestId }));
    let replacedKey = oldKey;
    // Recover cleanup even when an earlier commit succeeded but its response was lost.
    if (!replacedKey && ticket.photoId) {
      const { data } = await supabase.from("media_assets").select("object_key").eq("id", ticket.photoId)
        .eq("owner_id", current.user.id).eq("status", "deleted").maybeSingle();
      replacedKey = data?.object_key;
    }
    if (replacedKey) await deleteR2Object(String(replacedKey)).catch(() => console.warn("Replaced photo cleanup pending", { requestId }));
    try {
      invalidatePublicCatalog();
      revalidatePath("/");
      revalidatePath(`/business-profile/${business.slug}`);
      revalidatePath(`/tenant-dashboard/${ticket.kind === "business" ? "profile" : "services"}`);
    }
    catch { console.warn("Photo saved; page revalidation pending", { requestId }); }
    if (ticket.kind === "business") {
      const { data, error: refreshError } = await supabase.from("businesses").select("cover_photo_path").eq("id", businessId).single();
      if (refreshError) throw refreshError;
      return NextResponse.json({ photos: await businessPhotos(supabase, businessId, data.cover_photo_path) }, { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ asset: { id: ticket.id, objectKey: key, category: "service_photo", visibility: "public", contentType: finalType,
      byteSize: finalSize, originalFilename: finalName, status: "active", url: `/api/business-photos/${ticket.id}` } }, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    if (cause instanceof UploadError || cause instanceof BusinessPhotoValidationError) {
      if (cause instanceof BusinessPhotoValidationError || (cause.status === 400 && stage === "validation")) {
        await failPending?.().catch(() => console.warn("Invalid upload cleanup pending", { requestId }));
      }
      return NextResponse.json({ error: cause.message }, { status: cause instanceof UploadError ? cause.status : 400 });
    }
    const diagnostic = cause as { code?: string; name?: string; $metadata?: { httpStatusCode?: number } };
    console.error("Direct photo upload failed", { requestId, stage, code: diagnostic.code, name: diagnostic.name, storageStatus: diagnostic.$metadata?.httpStatusCode });
    const message = stage === "configuration" ? "Photo uploads need a separate private R2 staging bucket. Contact support."
      : stage === "reservation" || stage === "metadata" ? "Photo metadata could not be saved. Check migration 0032 and upload permissions."
      : stage === "validation" ? "The uploaded image could not be validated. Retry this image."
      : "The photo upload could not be completed. Retry this image.";
    return NextResponse.json({ error: `${message} Reference: ${requestId}`, requestId }, { status: 503 });
  }
}
