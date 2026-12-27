import type { AppointmentRequest } from "./types";

export function appointmentStart(row: Pick<AppointmentRequest, "startsAt" | "appointmentDate" | "appointmentTime">) {
  const instant = Date.parse(row.startsAt ?? "");
  if (Number.isFinite(instant)) return instant;
  const match = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?\s*(am|pm)?$/i.exec(row.appointmentTime.trim());
  if (!match) return Number.POSITIVE_INFINITY;
  const hour = Number(match[1]);
  const suffix = match[4]?.toLowerCase();
  if (suffix ? hour < 1 || hour > 12 : hour > 23) return Number.POSITIVE_INFINITY;
  const hours = suffix ? (hour % 12) + (suffix === "pm" ? 12 : 0) : hour;
  return Date.parse(row.appointmentDate + "T" + String(hours).padStart(2, "0") + ":" + match[2] + ":" + (match[3] ?? "00") + "+08:00");
}

export function isUpcoming(row: AppointmentRequest, now: number) {
  const start = appointmentStart(row);
  return row.status === "Confirmed" && Number.isFinite(start) && start > now;
}
