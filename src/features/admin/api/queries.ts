import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server-client";
import { requireRole } from "@/server/auth/guard";
import { documentProgress } from "@/features/tenancy/application-documents";

export async function getProviderApplications(page: number) {
  await requireRole("admin", "/admin/provider-applications");
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("provider_applications")
    .select("id, applicant_id, status, provider_type, business_name, business_description, years_experience, location_details, selected_services, selected_plan, identity_details, upload_manifest, review_notes, submitted_at, reviewed_at")
    .order("submitted_at", { ascending: false }).order("id").range((page - 1) * 20, page * 20);
  if (error) throw new Error("Unable to load provider applications.");

  const rows = (data ?? []).slice(0, 20);
  const applicantIds = rows.map((application) => String(application.applicant_id));
  const { data: profiles, error: profileError } = applicantIds.length
    ? await supabase.from("profiles").select("id, email, display_name").in("id", applicantIds)
    : { data: [] };
  const profileById = new Map((profiles ?? []).map((profile) => [String(profile.id), profile]));
  const applicationIds = rows.map((application) => String(application.id));
  const { data: mediaAssets, error: assetError } = applicationIds.length
    ? await supabase
        .from("media_assets")
        .select("id, provider_application_id, owner_id, original_filename, status")
        .in("provider_application_id", applicationIds)
        .eq("category", "identity_document").eq("visibility", "private")
        .eq("status", "active")
    : { data: [] };
  if (profileError || assetError) throw new Error("Could not load applicant details. Try again.");
  const applications = rows.map((application) => {
    const assets = (mediaAssets ?? []).filter((file) =>
      file.provider_application_id === application.id && file.owner_id === application.applicant_id);
    const documents = documentProgress(application.upload_manifest, assets);
    return {
      incomplete: application.status === "pending" && (!documents || documents.some((doc) => !doc.assetId)),
      id: String(application.id),
      plan: application.selected_plan as string | null,
      applicantId: String(application.applicant_id),
      applicant: profileById.get(String(application.applicant_id)) ?? null,
      status: String(application.status),
      providerType: String(application.provider_type),
      businessName: String(application.business_name),
      businessDescription: String(application.business_description),
      yearsExperience: application.years_experience === null ? null : Number(application.years_experience),
      locationDetails: application.location_details,
      selectedServices: Array.isArray(application.selected_services) ? application.selected_services.map(String) : [],
      identityDetails: application.identity_details,
      identityDocuments: assets.map((file) => ({
        label: String(file.original_filename || "Verification document"),
        url: "/admin/provider-applications/" + application.id + "/documents/" + file.id,
      })),
      reviewNotes: application.review_notes ? String(application.review_notes) : null,
      submittedAt: String(application.submitted_at),
      reviewedAt: application.reviewed_at ? String(application.reviewed_at) : null,
    };
  });
  return { applications, more: (data?.length ?? 0) > 20 };
}
