import "server-only";
import { groupByKey, readPages } from "@/lib/supabase/pages";
import { documentProgress } from "../application-documents";

import { createSupabaseServerClient, createSupabasePublicClient } from "@/lib/supabase/server-client";
import { requireRole } from "@/server/auth/guard";
import { getCurrentProfile } from "@/server/auth/session";
import { businessPhotos } from "@/features/business-photos/server";
import type { BusinessCardProps } from "@/components/landing/business-card";
import { formatBusinessAddress } from "@/features/business-profile/location";
import type { BusinessAmenity } from "@/features/business-profile/amenities";
import type { BusinessLocationDetails } from "@/features/business-profile/location";
import type { ProviderApplicationSummary, TenancyBusiness, TenancyService } from "../types";

function mapLocation(row: Record<string, unknown> | null): BusinessLocationDetails | undefined {
  if (!row) return undefined;
  const longitude = typeof row.longitude === "number" ? row.longitude : null;
  const latitude = typeof row.latitude === "number" ? row.latitude : null;
  return {
    province: String(row.province ?? ""),
    cityMunicipality: String(row.city_municipality ?? ""),
    barangay: String(row.barangay ?? ""),
    streetAddress: String(row.street_address ?? ""),
    landmark: String(row.landmark ?? ""),
    additionalDetails: String(row.additional_details ?? ""),
    coordinates: longitude !== null && latitude !== null ? [longitude, latitude] : null,
  };
}

function mapBusiness(row: Record<string, unknown>): TenancyBusiness {
  const location = Array.isArray(row.business_locations) ? row.business_locations[0] : row.business_locations;
  const hours = (Array.isArray(row.business_hours) ? row.business_hours : []).map((entry) => ({
    day: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][Number(entry.day_of_week)] ?? "Monday",
    open: Boolean(entry.is_open),
    openTime: String(entry.open_time ?? "08:00").slice(0, 5),
    closeTime: String(entry.close_time ?? "20:00").slice(0, 5),
  }));
  const amenities = (Array.isArray(row.business_amenities) ? row.business_amenities : []).map((entry) => ({
    id: String(entry.amenity_id),
    label: String(entry.label),
    custom: Boolean(entry.is_custom),
  })) as BusinessAmenity[];
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    slug: String(row.slug),
    name: String(row.name),
    createdAt: String(row.created_at),
    providerType: String(row.provider_type),
    description: String(row.description ?? ""),
    yearsExperience: row.years_experience === null ? null : Number(row.years_experience),
    facebookPage: String(row.facebook_page ?? ""),
    status: row.status as TenancyBusiness["status"],
    verified: Boolean(row.verified),
    coverPhotoPath: row.cover_photo_path ? String(row.cover_photo_path) : null,
    location: mapLocation(location ?? null),
    hours,
    amenities,
  };
}

async function getActiveMedia(supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>, column: "business_id" | "service_id", ids: string[]) {
  const media = [];
  for (let index = 0; index < ids.length; index += 50) {
    const batch = ids.slice(index, index + 50);
    const { data, error } = await readPages((start, end) => supabase
      .from("media_assets")
      .select("id, business_id, service_id, object_key, display_order, created_at", { count: "exact" })
      .in(column, batch).eq("status", "active").eq("visibility", "public")
      .in("category", column === "service_id" ? ["service_photo"] : ["business_cover", "business_gallery"])
      .order("created_at").order("id").range(start, end));
    if (error) throw new Error("Unable to load business media.");
    media.push(...data.map((asset) => ({ ...asset, url: "/api/business-photos/" + asset.id })));
  }
  return groupByKey(media, (asset) => String(asset[column]));
}

function compareServicePhotos(
  a: { display_order?: number | null; created_at: unknown; id: unknown },
  b: { display_order?: number | null; created_at: unknown; id: unknown },
) {
  return (a.display_order ?? Number.MAX_SAFE_INTEGER) - (b.display_order ?? Number.MAX_SAFE_INTEGER)
    || String(a.created_at).localeCompare(String(b.created_at))
    || String(a.id).localeCompare(String(b.id));
}

export async function getMyProviderApplication(): Promise<ProviderApplicationSummary | null> {
  const current = await getCurrentProfile();
  if (!current?.user) return null;

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("provider_applications")
    .select("id, status, business_id, business_name, review_notes, submitted_at, reviewed_at, upload_manifest, identity_documents")
    .eq("applicant_id", current.user.id)
    .order("submitted_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw new Error("Application status is temporarily unavailable.");
  if (!data) return null;
  const files = data.status === "pending" && data.upload_manifest?.length
    ? await supabase.from("media_assets").select("id,original_filename")
        .eq("owner_id", current.user.id).eq("provider_application_id", data.id)
        .eq("status", "active").eq("visibility", "private").eq("category", "identity_document")
        .order("created_at").order("id")
    : { data: [], error: null };
  if (files.error) throw new Error("Application uploads are temporarily unavailable.");
  const documents = data.status === "pending" ? documentProgress(data.upload_manifest, files.data ?? []) : [];
  if (!documents) throw new Error("Application document information unavailable.");
  return {
    needsLink: Array.isArray(data.identity_documents) &&
      data.identity_documents.some((file: { path?: string }) => Boolean(file?.path)),
    documents,
    id: String(data.id),
    status: data.status as ProviderApplicationSummary["status"],
    businessId: data.business_id ? String(data.business_id) : null,
    businessName: String(data.business_name),
    reviewNotes: data.review_notes ? String(data.review_notes) : null,
    submittedAt: String(data.submitted_at),
    reviewedAt: data.reviewed_at ? String(data.reviewed_at) : null,
  };
}

export async function getMyBusiness() {
  const current = await requireRole("provider", "/tenant-dashboard/profile");
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("businesses")
    .select("*, business_locations(*), business_hours(*), business_amenities(*)")
    .eq("owner_id", current.user.id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("Unable to load the provider business.");
  if (!data) return null;
  const business = mapBusiness(data);
  const photos = await businessPhotos(supabase, business.id, business.coverPhotoPath);
  return { ...business, photos, coverPhotoPath: photos.find((photo) => photo.isCover)?.url ?? null };
}

export async function getMyServices(businessId?: string) {
  const current = await requireRole("provider", "/tenant-dashboard/services");
  const supabase = await createSupabaseServerClient();
  if (!businessId) {
    const { data: business, error } = await supabase.from("businesses").select("id").eq("owner_id", current.user.id).maybeSingle();
    if (error) throw new Error("Unable to load provider business.");
    if (!business) return [];
    businessId = business.id;
  }
  const { data, error } = await readPages((start, end) => supabase.from("business_services")
    .select("id, business_id, title, category, description, starting_price, duration_minutes, status, business_service_photos(storage_path,sort_order)", { count: "exact" })
    .eq("business_id", businessId).order("created_at", { ascending: false }).order("id").range(start, end));
  if (error) throw new Error("Unable to load provider services.");
  const serviceIds = (data ?? []).map((row) => String(row.id));
  const media = await getActiveMedia(supabase, "service_id", serviceIds);
  return data.map((row): TenancyService => {
    const photos = (Array.isArray(row.business_service_photos) ? row.business_service_photos : []) as Array<Record<string, unknown>>;
    const serviceMedia = (media.get(String(row.id)) ?? [])
      .sort(compareServicePhotos);
    const r2Photos = serviceMedia.map((asset) => String(asset.url));
    const r2AssetIds = serviceMedia.map((asset) => String(asset.id));
    return {
      id: String(row.id),
      businessId: String(row.business_id),
      category: String(row.category),
      title: String(row.title),
      description: String(row.description),
      price: row.starting_price === null ? "" : `₱${Number(row.starting_price).toLocaleString("en-PH")}`,
      duration: row.duration_minutes ? `${row.duration_minutes} min` : "By appointment",
      status: ({ active: "Active", draft: "Draft", paused: "Paused" } as const)[row.status as "active" | "draft" | "paused"],
      photos: r2Photos.length ? r2Photos : photos.sort((a, b) => Number(a.sort_order) - Number(b.sort_order)).map((photo) => String(photo.storage_path)),
      photoAssetIds: r2Photos.length ? r2AssetIds : photos.map(() => null),
    };
  });
}

export async function getPublishedBusiness(slug: string) {
  const supabase = await createSupabasePublicClient();
  const { data, error } = await supabase
    .from("businesses")
    .select("*, business_locations(*), business_hours(*), business_amenities(*)")
    .eq("slug", slug)
    .eq("status", "published")
    .maybeSingle();
  if (error) throw new Error("Unable to load this business.");
  if (!data) return null;
  const business = mapBusiness(data);
  const photos = await businessPhotos(supabase, business.id, business.coverPhotoPath);
  return { ...business, photos, coverPhotoPath: photos.find((photo) => photo.isCover)?.url ?? null };
}

export async function getPublishedBusinessServices(businessId: string) {
  const supabase = await createSupabasePublicClient();
  const { data, error } = await readPages((start, end) => supabase
    .from("business_services")
    .select("id, category, title, description, starting_price, duration_minutes, status, businesses!inner(status)", { count: "exact" })
    .eq("business_id", businessId)
    .eq("businesses.status", "published")
    .eq("status", "active")
    .order("created_at", { ascending: true }).order("id").range(start, end));
  if (error) throw new Error("Unable to load business services.");
  const media = await getActiveMedia(supabase, "service_id", (data ?? []).map((row) => String(row.id)));
  return (data ?? []).map((row) => ({
    id: String(row.id),
    category: String(row.category),
    title: String(row.title),
    description: String(row.description),
    startingPrice: row.starting_price === null ? null : Number(row.starting_price),
    duration: row.duration_minutes ? `${row.duration_minutes} min` : "By appointment",
    status: "Active" as const,
    price: row.starting_price === null ? "Contact for pricing" : `₱${Number(row.starting_price).toLocaleString("en-PH")}`,
    photos: (media.get(String(row.id)) ?? [])
      .sort(compareServicePhotos)
      .map((asset) => String(asset.url)),
  }));
}

export async function getPublishedBusinessCards(): Promise<BusinessCardProps[]> {
  const supabase = await createSupabasePublicClient();
  // Explicit status filtering also protects owner/admin sessions, whose RLS
  // permissions can otherwise read unpublished records.
  const { data, error } = await readPages((start, end) => supabase.from("businesses")
    .select("id, slug, name, provider_type, cover_photo_path, business_locations(*), business_services(category, starting_price, status)", { count: "exact" })
    .eq("status", "published").order("created_at", { ascending: false }).order("id").range(start, end));
  if (error) throw new Error("Unable to load businesses.");
  const ids = (data ?? []).map((business) => String(business.id));
  const media = await getActiveMedia(supabase, "business_id", ids);
  return (data ?? []).map((row) => {
    const location = mapLocation(Array.isArray(row.business_locations) ? row.business_locations[0] : row.business_locations);
    const services = row.business_services.filter((service) => service.status === "active");
    const prices = services.flatMap((service) => service.starting_price === null ? [] : [Number(service.starting_price)]);
    const photos = (media.get(String(row.id)) ?? [])
      .sort((a, b) => Number(b.object_key === row.cover_photo_path) - Number(a.object_key === row.cover_photo_path));
    return {
      slug: String(row.slug), businessName: String(row.name), location: formatBusinessAddress(location),
      locationDetails: location, coordinates: location?.coordinates ?? undefined, rating: "",
      services: [...new Set(services.map((service) => service.category))].join(", ") || String(row.provider_type),
      priceStarts: prices.length ? `₱${Math.min(...prices).toLocaleString("en-PH")}` : "",
      images: photos.some((photo) => photo.object_key === row.cover_photo_path)
        ? photos.map((photo) => ({ src: `/api/business-photos/${photo.id}`, alt: String(row.name) })) : [],
    };
  });
}
