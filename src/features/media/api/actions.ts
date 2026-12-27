"use server";

import { invalidatePublicCatalog } from "@/features/tenancy/api/catalog-invalidation";
import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server-client";
import { getRequiredSupabaseConfig } from "@/lib/supabase/config";
import { createClient } from "@supabase/supabase-js";
import { getCurrentProfile } from "@/server/auth/session";
import { checkLimit } from "@/server/rate-limit";
import { createHash } from "node:crypto";
import { z } from "zod";
import { validateBusinessImageUpload } from "@/features/business-photos/validate";
import { isCompletePdf } from "../pdf";
import { createR2DownloadUrl, createPhotoStagingUrl, readStagedPhoto, putValidatedPhoto, deleteStagedPhoto, deleteR2Object } from "@/lib/r2/client";
import { mediaUploadRequestSchema, type MediaUploadRequest } from "../schemas";

import type { MediaAsset, MediaUploadTicket } from "../types";

type ActionResult<T = MediaAsset> = { ok: true; data: T } | { ok: false; error: string };

function safeFilename(fileName: string) {
  return fileName.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "upload";
}

async function canManageTarget(input: MediaUploadRequest, userId: string, isAdmin: boolean) {
  if (isAdmin) return true;
  const supabase = await createSupabaseServerClient();
  if (input.businessId) {
    const { data } = await supabase.from("businesses").select("id").eq("id", input.businessId).eq("owner_id", userId).maybeSingle();
    if (!data) return false;
  }
  if (input.serviceId) {
    const { data } = await supabase.from("business_services").select("id, businesses!inner(owner_id)").eq("id", input.serviceId).eq("businesses.owner_id", userId).maybeSingle();
    if (!data) return false;
  }
  if (input.providerApplicationId) {
    const { data } = await supabase.from("provider_applications").select("id").eq("id", input.providerApplicationId).eq("applicant_id", userId).maybeSingle();
    if (!data) return false;
  }
  return true;
}

function objectKey(input: MediaUploadRequest, userId: string, assetId: string) {
  const target = input.businessId
    ? `businesses/${input.businessId}`
    : input.serviceId
      ? `services/${input.serviceId}`
      : input.providerApplicationId
        ? `applications/${input.providerApplicationId}`
        : `users/${userId}`;
  return `${target}/${input.category}/${assetId}-${safeFilename(input.fileName)}`;
}

async function getOwnedAsset(assetId: string) {
  if (!z.string().uuid().safeParse(assetId).success) return null;
  const current = await getCurrentProfile();
  if (!current?.user || !current.profile) return null;
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("media_assets").select("*").eq("id", assetId).maybeSingle();
  if (!data || !current.user.email_confirmed_at) return null;
  const target = data.service_id ? `services/${data.service_id}`
    : data.provider_application_id ? `applications/${data.provider_application_id}`
    : `businesses/${data.business_id}`;
  const prefix = `${target}/${data.category}/${data.id}-`;
  if (!data.object_key.startsWith(prefix) || !/^[a-z0-9._-]+$/i.test(data.object_key.slice(prefix.length))) return null;
  if (current.profile.role !== "admin" && data.owner_id !== current.user.id) return null;
  return { current, supabase, data };
}

export async function createMediaUpload(input: unknown): Promise<ActionResult<MediaUploadTicket>> {
  const parsed = mediaUploadRequestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "The upload details are invalid." };
  if (["business_cover", "business_gallery"].includes(parsed.data.category)) return { ok: false, error: "Use the Business photos manager to upload gallery images." };
  if (parsed.data.category === "service_photo") return { ok: false, error: "Use the Services photo uploader so images are validated before storage." };
  const current = await getCurrentProfile();
  if (!current?.user?.email_confirmed_at || !current.profile) return { ok: false, error: "You must be signed in to upload files." };
  if (!(await canManageTarget(parsed.data, current.user.id, current.profile.role === "admin"))) return { ok: false, error: "You are not allowed to upload to this record." };

  const assetId = crypto.randomUUID();
  const supabase = await createSupabaseServerClient();
  const { error: quotaError } = await supabase.rpc("consume_photo_upload_quota", { p_phase: "document_reserve" });
  if (quotaError) return { ok: false, error: "Upload limit reached or unavailable. Please try again later." };
  const key = objectKey(parsed.data, current.user.id, assetId);
  const { error } = await supabase.from("media_assets").insert({
    id: assetId,
    owner_id: current.user.id,
    business_id: parsed.data.businessId ?? null,
    service_id: parsed.data.serviceId ?? null,
    provider_application_id: parsed.data.providerApplicationId ?? null,
    category: parsed.data.category,
    visibility: parsed.data.visibility,
    object_key: key,
    original_filename: parsed.data.fileName,
    content_type: parsed.data.contentType,
    byte_size: parsed.data.byteSize,
    status: "pending",
  });
  if (error) return { ok: false, error: "Unable to create the media upload record." };
  try {
    const uploadUrl = await createPhotoStagingUrl(`pending/media/${current.user.id}/${assetId}`, parsed.data.contentType, parsed.data.byteSize);
    return { ok: true, data: { assetId, objectKey: key, uploadUrl, expiresIn: 600 } };
  } catch {
    await supabase.from("media_assets").delete().eq("id", assetId);
    return { ok: false, error: "Cloudflare R2 is not configured or unavailable." };
  }
}

export async function completeMediaUpload(assetId: string): Promise<ActionResult> {
  const owned = await getOwnedAsset(assetId);
  if (!owned) return { ok: false, error: "Media asset not found or access denied." };
  const { data, supabase } = owned;
  if (["business_cover", "business_gallery", "service_photo"].includes(data.category)) return { ok: false, error: "Use the validated photo uploader." };
  if (data.status === "active") return { ok: true, data: await mapAsset(data) };
  if (data.status !== "pending") return { ok: false, error: "This upload is no longer pending." };
  const { error: quotaError } = await supabase.rpc("consume_photo_upload_quota", { p_phase: "document_validate" });
  if (quotaError) return { ok: false, error: "Upload verification is unavailable. Please try again later." };
  const stagingKey = `pending/media/${data.owner_id}/${assetId}`;
  try {
    const size = Number(data.byte_size);
    if (!Number.isSafeInteger(size) || size < 1 || size > 5 * 1024 * 1024) throw new Error("Invalid upload size");
    const bytes = await readStagedPhoto(stagingKey, size);
    if (data.content_type === "application/pdf") {
      if (data.category !== "identity_document" || !/\.pdf$/i.test(data.original_filename) || !isCompletePdf(bytes)) throw new Error("Invalid document");
    } else {
      await validateBusinessImageUpload(bytes, data.original_filename, data.content_type);
    }
    await putValidatedPhoto(data.object_key, bytes, data.content_type, createHash("sha256").update(bytes).digest("hex"));
    let writer = supabase;
    if (data.category === "identity_document") {
      const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!secret) throw new Error("Document verification is unavailable");
      writer = createClient(getRequiredSupabaseConfig().url, secret, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
    }
    const { data: updated, error } = await writer.from("media_assets")
      .update({ status: "active", uploaded_at: new Date().toISOString() })
      .eq("id", assetId).eq("owner_id", data.owner_id).eq("object_key", data.object_key)
      .eq("category", data.category).eq("status", "pending").select("*").single();
    if (error) throw error;
    await deleteStagedPhoto(stagingKey).catch(() => {});
    if (updated.visibility === "public") invalidatePublicCatalog();
    return { ok: true, data: await mapAsset(updated) };
  } catch {
    // A concurrent completion may already have succeeded. The ticket can be retried.
    return { ok: false, error: "The uploaded file could not be verified." };
  }
}

async function mapAsset(row: Record<string, unknown>): Promise<MediaAsset> {
  const visibility = row.visibility as MediaAsset["visibility"];
  const url = await createR2DownloadUrl(String(row.object_key));
  return {
    id: String(row.id),
    objectKey: String(row.object_key),
    category: row.category as MediaAsset["category"],
    visibility,
    contentType: String(row.content_type),
    byteSize: Number(row.byte_size),
    originalFilename: String(row.original_filename),
    status: row.status as MediaAsset["status"],
    url,
  };
}

export async function getMediaUrl(assetId: string): Promise<ActionResult<{ url: string }>> {
  const owned = await getOwnedAsset(assetId);
  if (!owned || owned.data.status !== "active") return { ok: false, error: "Media asset not found or access denied." };
  const denied = await checkLimit("document", owned.current.user.id);
  if (denied) return { ok: false, error: denied.message };
  const url = await createR2DownloadUrl(String(owned.data.object_key));
  return { ok: true, data: { url } };
}

export async function deleteMediaAsset(assetId: string): Promise<ActionResult<{ id: string }>> {
  const owned = await getOwnedAsset(assetId);
  if (!owned) return { ok: false, error: "Media asset not found or access denied." };
  if (owned.data.category === "service_photo") return { ok: false, error: "Use the Services photo manager." };
  if (["business_cover", "business_gallery"].includes(owned.data.category)) return { ok: false, error: "Use the Business photos manager." };
  try {
    await deleteR2Object(String(owned.data.object_key));
    const { error } = await owned.supabase.from("media_assets").delete().eq("id", assetId);
    if (error) throw error;
    invalidatePublicCatalog();
    revalidatePath("/tenant-dashboard/profile");
    revalidatePath("/tenant-dashboard/services");
    return { ok: true, data: { id: assetId } };
  } catch {
    await owned.supabase.from("media_assets").update({ status: "deleted" }).eq("id", assetId);
    return { ok: false, error: "The R2 object could not be removed completely." };
  }
}

export async function linkApplicationMedia(applicationId: string, assetIds: string[]) {
  if (!z.string().uuid().safeParse(applicationId).success ||
      !Array.isArray(assetIds) || assetIds.length > 30 ||
      !z.array(z.string().uuid()).safeParse(assetIds).success) {
    return { ok: false, error: "Invalid application files." } as const;
  }
  const current = await getCurrentProfile();
  if (!current?.user) return { ok: false, error: "You must be signed in." } as const;
  const supabase = await createSupabaseServerClient();
  const { data: application } = await supabase.from("provider_applications").select("id").eq("id", applicationId).eq("applicant_id", current.user.id).maybeSingle();
  if (!application) return { ok: false, error: "Application not found." } as const;
  const { data: assets, error: readError } = await supabase
    .from("media_assets")
    .select("object_key, original_filename, content_type, byte_size")
    .in("id", assetIds)
    .eq("owner_id", current.user.id)
    .eq("provider_application_id", applicationId)
    .eq("category", "identity_document")
    .eq("visibility", "private")
    .eq("status", "active");
  if (readError || !assets || assets.length !== new Set(assetIds).size) {
    return { ok: false, error: "Application files could not be verified." } as const;
  }
  const { error } = await supabase.from("provider_applications").update({ identity_documents: assets })
    .eq("id", applicationId).eq("applicant_id", current.user.id).eq("status", "pending").select("id").single();
  return error ? { ok: false, error: "Application files could not be linked." } as const : { ok: true } as const;
}
