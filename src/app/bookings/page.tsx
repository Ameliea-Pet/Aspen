import { SiteHeader } from "@/components/landing/site-header";
import { CustomerBookingsPage } from "@/features/appointments/components/customer-bookings-page";
import { readAppointments } from "@/features/appointments/api/read";
import { requireUser } from "@/server/auth/guard";

export const dynamic = "force-dynamic";

export default async function CustomerBookingsRoute() {
  const current = await requireUser("/bookings");
  const { appointments, asOf, failed: error } = await readAppointments("customer_id", current.user.id, false);

  return (
    <>
      <SiteHeader />
      <CustomerBookingsPage
        initialAppointments={appointments} asOf={asOf}
        loadError={error ? "We could not load your bookings. Please refresh and try again." : undefined}
      />
    </>
  );
}
