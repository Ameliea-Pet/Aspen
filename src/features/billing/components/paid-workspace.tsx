import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getDashboardBusiness } from "@/features/tenant-dashboard/overview-data";
import { getBillingAccess } from "../api/queries";

export async function PaidWorkspace({ children }: { children: ReactNode }) {
  const business = await getDashboardBusiness();
  if (business.error) throw new Error("Could not verify your business.");
  if (business.data) {
    const { data, error } = await getBillingAccess(business.data.id);
    if (error || typeof data !== "boolean")
      throw new Error("Could not verify billing access.");
    if (!data) redirect("/tenant-dashboard/billing");
  }
  return children;
}
