import { appointmentRequestSchema } from "../schemas";
import type { AppointmentRequest } from "../types";

export function mapAppointmentRow(row: Record<string, unknown>): AppointmentRequest | null {
  const result = appointmentRequestSchema.safeParse({
    appointmentId: String(row.id ?? ""),
    bookingReference: row.booking_reference || undefined,
    businessId: String(row.business_id ?? ""),
    businessName: String(row.business_name ?? "Business provider"),
    serviceId: String(row.service_id ?? ""),
    customerId: String(row.customer_id ?? ""),
    customerName: String(row.customer_name ?? ""),
    customerEmail: String(row.customer_email ?? ""),
    customerPhone: String(row.customer_phone ?? ""),
    serviceName: String(row.service_name ?? ""),
    appointmentDate: String(row.appointment_date ?? ""),
    appointmentTime: String(row.appointment_time ?? ""),
    petName: String(row.pet_name ?? ""),
    petType: String(row.pet_type ?? ""),
    notes: String(row.notes ?? ""),
    status: row.status,
    startsAt: row.starts_at ?? undefined,
    rejectionReason: row.rejection_reason ? String(row.rejection_reason) : undefined,
  });
  return result.success ? result.data : null;
}
