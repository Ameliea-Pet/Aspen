import "server-only";
import { readPages } from "@/lib/supabase/pages";
import { createSupabaseServerClient } from "@/lib/supabase/server-client";
import { mapAppointmentRow } from "./queries";

const fields = "id, booking_reference, business_id, business_name, service_id, customer_id, customer_name, customer_email, customer_phone, service_name, appointment_date, appointment_time, starts_at, pet_name, pet_type, notes, status, rejection_reason";

export async function readAppointments(column: "customer_id" | "business_uuid", id: string, notifications = false) {
  const db = await createSupabaseServerClient();
  const { data, error } = await readPages((start, end) => db.from("appointments")
    .select(fields, { count: "exact" }).eq(column, id)
    .order(notifications ? "updated_at" : "appointment_date", { ascending: !notifications })
    .order("id").range(start, end));
  const asOf = Date.now();
  if (error) return { failed: true, appointments: [], asOf };
  const appointments = data.map(mapAppointmentRow).filter((row) => row !== null);
  if (appointments.length !== data.length) console.warn("Invalid appointment records", { count: data.length - appointments.length });
  return { appointments, asOf, failed: appointments.length !== data.length };
}
