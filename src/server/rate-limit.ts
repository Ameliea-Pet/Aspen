import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import { isIP } from "node:net";

const policies = {
  locations: [30, 60],
  geocode: [10, 60],
  nominatim: [1, 1],
  read: [120, 60],
  proof: [5, 3600],
  invoice: [30, 600],
  document: [30, 60],
  photo: [120, 60],
  profile: [20, 600],
  serviceMedia: [60, 600],
  loginIp: [40, 900],
  login: [10, 900],
  signup: [5, 900],
  forgot: [3, 1800],
  resend: [3, 900],
  emailIp: [20, 900],
} as const;

export type Policy = keyof typeof policies;
export type Denial = { status: 429 | 503; retry: number; message: string };

export function clientAddress(headers: Headers) {
  // Trust only a platform-overwritten header. Self-hosted installations must
  // explicitly opt in behind a proxy that strips incoming client IP headers.
  const header = process.env.VERCEL === "1" ? "x-vercel-forwarded-for"
    : process.env.RATE_LIMIT_TRUST_PROXY === "true" ? "x-real-ip" : null;
  const value = header && headers.get(header)?.trim();
  if (!value || value.includes("%") || !isIP(value)) return "shared";
  return isIP(value) === 6 ? new URL("http://[" + value + "]").hostname.slice(1, -1) : value;
}

// Development only. Deployed instances must share durable atomic counters.
const local = new Map<string, { hits: number; expires: number }>();
const localKey = randomBytes(32);
function localRetry(id: string, limit: number, seconds: number) {
  const now = Date.now();
  for (const [key, window] of local) if (window.expires <= now) local.delete(key);
  const window = local.get(id) ?? { hits: 0, expires: now + seconds * 1000 };
  local.set(id, window);
  return ++window.hits > limit ? Math.ceil((window.expires - now) / 1000) : 0;
}

export async function checkLimit(policy: Policy, subject: string): Promise<Denial | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const key = process.env.RATE_LIMIT_HMAC_KEY;
  const [limit, seconds] = policies[policy];
  try {
    if (!key && process.env.NODE_ENV === "development" && !process.env.VERCEL) {
      const retry = localRetry(createHmac("sha256", localKey).update(policy + ":" + subject).digest("hex"), limit, seconds);
      return retry ? { status: 429, retry, message: "Too many requests. Please wait and try again." } : null;
    }
    if (!url || !secret || !key || key.length < 32 || !subject) throw new Error();
    const hash = createHmac("sha256", key).update(policy + ":" + subject).digest("hex");
    const response = await fetch(url + "/rest/v1/rpc/consume_marketplace_limit", {
      method: "POST",
      headers: {
        apikey: secret, "Content-Type": "application/json",
        ...(!secret.startsWith("sb_secret_") ? { Authorization: "Bearer " + secret } : {}),
      },
      body: JSON.stringify({ p_bucket: "app:" + policy + ":" + hash, p_limit: limit, p_seconds: seconds }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) throw new Error();
    const retry: unknown = await response.json();
    if (typeof retry !== "number" || !Number.isInteger(retry) || retry < 0 || retry > seconds) throw new Error();
    if (retry === 0) return null;
    console.warn("Rate limit reached", { policy, retry });
    return { status: 429, retry, message: "Too many requests. Please wait and try again." };
  } catch {
    console.error("Rate limit unavailable", { policy });
    return { status: 503, retry: 15, message: "Temporarily unavailable. Please try again shortly." };
  }
}

export function limitResponse(denial: Denial) {
  return Response.json({
    error: denial.message, message: denial.message,
    error_code: denial.status === 429 ? "over_request_rate_limit" : "service_unavailable",
  }, {
    status: denial.status,
    headers: { "Cache-Control": "private, no-store", "Retry-After": String(denial.retry) },
  });
}

export async function limitRequest(policy: Policy, subject: string) {
  const denied = await checkLimit(policy, subject);
  return denied && limitResponse(denied);
}
