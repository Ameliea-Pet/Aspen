"use server";

import { redirect } from "next/navigation";
import { invalidatePublicCatalog } from "@/features/tenancy/api/catalog-invalidation";
import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server-client";
import { requireRole } from "@/server/auth/guard";
import { providerApplicationDecisionSchema } from "../schemas";

function redirectWithError(message: string): never {
  redirect(`/admin/provider-applications?error=${encodeURIComponent(message)}`);
}

export async function reviewProviderApplication(formData: FormData) {
  await requireRole("admin", "/admin/provider-applications");

  const parsed = providerApplicationDecisionSchema.safeParse({
    applicationId: formData.get("applicationId"),
    due: formData.get("due") || null,
    decision: formData.get("decision"),
    rejectionReason: formData.get("rejectionReason") ?? "",
  });
  if (!parsed.success) redirectWithError(parsed.error.issues[0]?.message ?? "The application decision is invalid.");

  const supabase = await createSupabaseServerClient();
  const result = parsed.data.decision === "approved"
    ? await supabase.rpc("approve_application_with_terms", { p_application_id: parsed.data.applicationId, p_due: parsed.data.due ?? null })
    : await supabase.rpc("reject_provider_application", {
        p_application_id: parsed.data.applicationId,
        p_rejection_reason: parsed.data.rejectionReason,
      });
  if (result.error) redirectWithError("The application could not be reviewed. Refresh its status and check the decision details.");

  invalidatePublicCatalog();
  revalidatePath("/admin/provider-applications");
  revalidatePath("/");
  revalidatePath("/wishlist");
  revalidatePath("/tenant-dashboard", "layout");
  redirect("/admin/provider-applications?reviewed=1");
}
