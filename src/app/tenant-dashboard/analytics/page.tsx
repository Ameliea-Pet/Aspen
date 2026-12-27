import { IconTile } from "@/components/ui/icon-tile";
import { BarChart3 } from "lucide-react";
import { Card } from "@/components/ui/card";

import { getDashboardBusiness } from "@/features/tenant-dashboard/overview-data";
import { createSupabaseServerClient } from "@/lib/supabase/server-client";

export default async function TenantAnalyticsPage() {
  const { data: business, error } = await getDashboardBusiness();
  if (error || !business) return <p role="alert">Business analytics are unavailable.</p>;
  const db = await createSupabaseServerClient();
  const count = () => db.from("appointments").select("id", { count: "exact", head: true }).eq("business_uuid", business.id);
  const results = await Promise.all([count(), count().eq("status", "Completed"), count().eq("status", "Cancelled")]);
  return (
    <>
      <h1 className="text-3xl font-bold">Analytics</h1>
      <p className="mt-1 text-slate-500">{business.name} · All appointment requests to date</p>
      <div className="mt-7 grid gap-4 sm:grid-cols-3">
        {["Total requests", "Completed", "Cancelled"].map((label, index) => (
          <Card key={label} className="p-5 shadow-none">
            <IconTile icon={BarChart3} className="mb-5" />
            <p className="text-sm text-slate-500">{label}</p>
            <strong className="text-2xl">{results[index].error ? "Unavailable" : results[index].count ?? "Unavailable"}</strong>
          </Card>
        ))}
      </div>
    </>
  );
}
