// null is intentionally unscheduled. undefined means the input is ambiguous.
export function durationMinutes(text: string): number | null | undefined {
  const value = text.trim().toLowerCase();
  if (!value || value === "by appointment") return null;
  const hours = /^(\d+)\s*(?:hours?|hrs?|h)(?:\s*(\d+)\s*(?:minutes?|mins?|m))?$/.exec(value);
  const minutes = /^(\d+)\s*(?:minutes?|mins?|m)?$/.exec(value);
  if (hours && Number(hours[2] ?? 0) >= 60) return undefined;
  const result = hours ? Number(hours[1]) * 60 + Number(hours[2] ?? 0) : Number(minutes?.[1]);
  return Number.isSafeInteger(result) && result > 0 && result <= 2147483647 ? result : undefined;
}

export function durationLabel(text: string) {
  const minutes = durationMinutes(text);
  return minutes === undefined ? undefined : minutes === null ? "By appointment" : minutes + " min";
}
