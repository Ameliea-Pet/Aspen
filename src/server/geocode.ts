import { limitRequest } from "./rate-limit";

// Per-instance reuse only. The shared upstream budget still applies across instances.
type Result = { data: unknown } | { blocked: Response };
const recent = new Map<string, { expires: number; data: unknown }>();
const pending = new Map<string, Promise<Result>>();

async function lookup(key: string, headers: HeadersInit): Promise<Result> {
  const blocked = await limitRequest("nominatim", "global");
  if (blocked) return { blocked };
  const response = await fetch(key, {
    headers, signal: AbortSignal.timeout(8000), cache: "no-store",
  });
  if (!response.ok) throw new Error("Location lookup failed");
  const data: unknown = await response.json();
  if (!Array.isArray(data)) throw new Error("Invalid location response");
  if (recent.size >= 256) recent.delete(recent.keys().next().value!);
  recent.set(key, { data, expires: Date.now() + 3600000 });
  return { data };
}

export async function geocode(url: URL | string, headers: HeadersInit): Promise<Result> {
  const key = url.toString();
  const cached = recent.get(key);
  if (cached && cached.expires > Date.now()) return { data: cached.data };
  recent.delete(key);
  const request = pending.get(key) ?? lookup(key, headers).finally(() => pending.delete(key));
  pending.set(key, request);
  const result = await request;
  return "blocked" in result ? { blocked: result.blocked.clone() } : result;
}
