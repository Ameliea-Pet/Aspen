import {
  AppointmentManagementPage,
} from "@/features/appointments";
import { readAppointments } from "@/features/appointments/api/read";
import { getMyBusiness } from "@/features/tenancy/api/queries";

export const dynamic = "force-dynamic";

export default async function TenantAppointmentsPage() {
  const business = await getMyBusiness();
  if (!business) {
    return (
      <>
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <h1 className="text-xl font-semibold">Complete your provider profile first</h1>
          <p className="mt-2 text-sm text-slate-500">Your appointment inbox will appear after a business is connected to this provider account.</p>
        </div>
      </>
    );
  }
  const { appointments, failed } = await readAppointments("business_uuid", business.id);
  return (
    <>
      {failed && <p role="alert" className="mb-4 rounded-lg bg-amber-50 p-4 text-amber-950">
        Some appointments could not be loaded. <a className="underline" href="/tenant-dashboard/appointments">Retry</a>
      </p>}
      {(!failed || appointments.length > 0) && <AppointmentManagementPage
        initialAppointments={appointments}
        businessId={business.slug}
      />}
    </>
  );
}
