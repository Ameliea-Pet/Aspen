import { NextResponse } from "next/server";
import { limitRequest } from "@/server/rate-limit";
import { invalidatePublicCatalog } from "@/features/tenancy/api/catalog-invalidation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { deleteR2Object, putR2Photo } from "@/lib/r2/client";
import { detectMediaType } from "@/features/media/validation";
import { businessPhotos, ownedPhotoBusiness } from "@/features/business-photos/server";
import { MAX_PROXY_PHOTO_BYTES as MAX_PHOTO_BYTES, validateBusinessPhoto } from "@/features/business-photos/types";
import { BusinessPhotoValidationError } from "@/features/business-photos/validate";
import { optimizeBusinessImage } from "@/features/business-photos/optimize";

export const runtime = "nodejs";
const inputSchema = z.object({
  businessId: z.string().uuid(), action: z.enum(["add", "replace", "cover", "delete", "add_cover", "replace_cover", "remove_cover"]),
  photoId: z.string().uuid().optional(),
}).refine((data) => ["add", "add_cover"].includes(data.action) || Boolean(data.photoId), "Select a photo.");

function failure(error: string, status = 400) { return NextResponse.json({ error }, { status }); }
class PhotoRequestTooLarge extends Error {}

export async function GET(request: Request) {
  const businessId = new URL(request.url).searchParams.get("businessId");
  if (!z.string().uuid().safeParse(businessId).success) return failure("Invalid business.");
  try {
    const owned = await ownedPhotoBusiness(businessId!);
    if (!owned) return failure("Sign in with the verified business owner account.", 403);
    const blocked = await limitRequest("read", owned.ownerId);
    if (blocked) return blocked;
    return NextResponse.json({ photos: await businessPhotos(owned.supabase, businessId!, owned.business.cover_photo_path) }, { headers: { "Cache-Control": "no-store" } });
  } catch { return failure("Unable to refresh the gallery. Your saved photos are retained.", 503); }
}

async function readPhotoForm(request: Request) {
  let bytes = 0;
  const body = request.body?.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > MAX_PHOTO_BYTES + 32_768) throw new PhotoRequestTooLarge();
      controller.enqueue(chunk);
    },
  }));
  return new Response(body, { headers: { "Content-Type": request.headers.get("content-type") ?? "" } }).formData();
}

export async function POST(request: Request) {
  // Same-origin mutations only; credentials stay in the authenticated server.
  if (request.headers.get("origin") !== new URL(request.url).origin) return failure("Request origin is not allowed.", 403);
  if (Number(request.headers.get("content-length")) > MAX_PHOTO_BYTES + 32_768) return failure("Each photo must be 4 MB or smaller.", 413);
  let newKey: string | undefined;
  let committed = false;
  let uncertainCommit = false;
  try {
    const form = await readPhotoForm(request);
    const parsed = inputSchema.safeParse({ businessId: form.get("businessId"), action: form.get("action"), photoId: form.get("photoId") || undefined });
    if (!parsed.success) return failure("Invalid photo request.");
    const { businessId, action, photoId } = parsed.data;
    const owned = await ownedPhotoBusiness(businessId);
    if (!owned) return failure("Sign in with the verified provider account that owns this business.", 403);
    const blocked = await limitRequest("photo", owned.ownerId);
    if (blocked) return blocked;
    const { supabase, business } = owned;
    // Check replacement ownership before uploading any bytes.
    const photos = await businessPhotos(supabase, businessId, business.cover_photo_path);
    if (!["add", "add_cover"].includes(action) && !photos.some((photo) => photo.id === photoId)) return failure("Photo not found.", 404);
    if (["add", "add_cover"].includes(action) && photos.length >= 12) return failure("You can upload up to 12 business photos.");
    if (["add", "replace", "add_cover", "replace_cover"].includes(action)) {
      const { error } = await supabase.rpc("consume_photo_upload_quota", { p_phase: "reserve" });
      if (error?.message?.includes("Upload rate limit reached")) return failure("Too many uploads. Please wait before uploading more files.", 429);
      if (error) return failure("Upload limits could not be checked. Please retry later.", 503);
    }
    const cover = photos.find((photo) => photo.isCover);
    if ((action === "add_cover" && cover) || (["replace_cover", "remove_cover"].includes(action) && cover?.id !== photoId)) {
      return failure("The cover photo changed. Reload this page before trying again.", 409);
    }
    const file = form.get("file");
    let newId: string | undefined;
    let validated: Awaited<ReturnType<typeof optimizeBusinessImage>> | undefined;
    if (["add", "replace", "add_cover", "replace_cover"].includes(action)) {
      if (!(file instanceof File)) return failure("Select a photo to upload.");
      if (file.size > MAX_PHOTO_BYTES) return failure("This legacy upload endpoint accepts up to 4 MiB. Refresh the page to use direct uploads.", 413);
      const invalid = validateBusinessPhoto(file);
      if (invalid) return failure(invalid);
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (detectMediaType(bytes) !== file.type) return failure("The file contents do not match its image format.");
      validated = await optimizeBusinessImage(bytes, file.name, file.type);
      newId = crypto.randomUUID();
      newKey = `businesses/${businessId}/business_gallery/${newId}-photo${validated.extension}`;
      await putR2Photo(newKey, validated.bytes, validated.contentType);
    }
    uncertainCommit = true;
    const { error } = await supabase.rpc("manage_business_photo", {
      p_business_id: businessId, p_action: action, p_photo_id: photoId ?? null,
      p_new_id: newId ?? null, p_filename: validated?.filename ?? null,
      p_content_type: validated?.contentType ?? null, p_byte_size: validated?.bytes.byteLength ?? null,
    });
    // A connection failure can occur after commit. Never delete the new object
    // when the database outcome is unknown; retain it for reconciliation.
    if (error) {
      uncertainCommit = !(/^[0-9A-Z]{5}$/.test(error.code ?? "") || error.code?.startsWith("PGRST"));
      console.error("Business photo metadata write failed", { code: error.code || "connection_error" });
      throw new Error("Photo metadata could not be saved.");
    }
    committed = true;
    const { data: deleted } = await supabase.from("media_assets").select("id, object_key, content_type")
      .eq("business_id", businessId).eq("status", "deleted").in("category", ["business_cover", "business_gallery"]).limit(12);
    for (const photo of deleted ?? []) {
      try {
        await deleteR2Object(String(photo.object_key));
        if (photo.content_type === "image/webp" && !String(photo.object_key).endsWith(".webp")) {
          await deleteR2Object(`${photo.object_key}.webp`);
        }
        await supabase.from("media_assets").delete().eq("id", photo.id).eq("status", "deleted");
      } catch { console.warn("Business photo removed from gallery; R2 cleanup will retry on the next gallery change."); }
    }
    invalidatePublicCatalog();
    revalidatePath("/"); revalidatePath("/wishlist");
    revalidatePath(`/business-profile/${business.slug}`); revalidatePath("/tenant-dashboard/profile");
    const { data: updated } = await supabase.from("businesses").select("cover_photo_path").eq("id", businessId).single();
    return NextResponse.json({ photos: await businessPhotos(supabase, businessId, updated?.cover_photo_path ?? null) });
  } catch (cause) {
    if (newKey && !committed && !uncertainCommit) {
      try { await deleteR2Object(newKey); } catch { console.warn("Unlinked business photo needs R2 cleanup."); }
    }
    if (cause instanceof PhotoRequestTooLarge) return failure("Each photo must be 4 MB or smaller.", 413);
    if (cause instanceof BusinessPhotoValidationError) return failure(cause.message);
    return failure(committed ? "The change was saved, but the gallery could not refresh. Reload this page." : "Unable to save the photo. Check the R2 configuration and database migration, then try again.", 503);
  }
}
