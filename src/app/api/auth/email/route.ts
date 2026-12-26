import { z } from "zod";
import { getRequiredSupabaseConfig } from "@/lib/supabase/config";
import { clientAddress, limitRequest } from "@/server/rate-limit";
import { emailSchema } from "@/shared/schemas/contact.schema";
import { passwordSchema } from "@/features/auth/schemas/auth.schema";
import { safeReturnPath } from "@/features/auth/return-path";

const input = z.object({
  email: emailSchema.pipe(z.string().max(254)),
  password: z.string().min(1).max(4096).optional(),
  gotrue_meta_security: z.object({ captcha_token: z.string().min(1).max(2048).optional() }).optional(),
  code_challenge: z.string().regex(/^[a-zA-Z0-9_-]{43,128}$/).optional(),
  code_challenge_method: z.literal("s256").optional(),
});
const operations = {
  login: "token?grant_type=password",
  signup: "signup",
  forgot: "recover",
  resend: "resend",
};
const headers = { "Cache-Control": "private, no-store" };
function failure(status: number, error_code = "invalid_request") {
  return Response.json({ error_code, message: "Unable to complete authentication." }, { status, headers });
}

async function readBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 16384) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

// Preserve the SDK's PKCE challenge and response handling. Rebuild the request
// from an allowlist. Never forward browser cookies, arbitrary headers or metadata.
export async function POST(request: Request) {
  const url = new URL(request.url);
  if (request.headers.get("origin") !== url.origin) return failure(403);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return failure(415);
  const operation = z.enum(["login", "signup", "forgot", "resend"]).safeParse(url.searchParams.get("op"));
  if (!operation.success) return failure(400);
  const op = operation.data;
  const ip = clientAddress(request.headers);
  const blocked = await limitRequest(op === "login" ? "loginIp" : op === "signup" ? "signup" : "emailIp", ip);
  if (blocked) return blocked;
  const parsed = input.safeParse(await readBody(request).catch(() => null));
  if (!parsed.success) return failure(400);
  const { email, password, gotrue_meta_security, code_challenge, code_challenge_method } = parsed.data;
  if (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() && !gotrue_meta_security?.captcha_token)
    return failure(400, "captcha_failed");
  if (op === "login" && !password) return failure(400);
  if (op !== "login" && (!code_challenge || !code_challenge_method)) return failure(400);
  if (op === "signup" && !passwordSchema.safeParse(password).success) return failure(400, "weak_password");
  if (op !== "signup") {
    const address = email.toLowerCase();
    const denied = await limitRequest(op, op === "login" ? ip + ":" + address : address);
    if (denied) return denied;
  }

  try {
    const { url: base, anonKey } = getRequiredSupabaseConfig();
    const target = new URL(base.replace(/\/+$/, "") + "/auth/v1/" + operations[op]);
    if (op !== "login") {
      const redirect = new URL(url.searchParams.get("redirect_to") ?? "", url.origin);
      if (redirect.origin !== url.origin || redirect.pathname !== "/callback" ||
          redirect.username || redirect.password || redirect.hash) return failure(400);
      const next = redirect.searchParams.get("next");
      if (!next || safeReturnPath(next, "") !== next ||
          (op === "forgot" ? next !== "/reset-password" :
            redirect.searchParams.get("flow") !== "verification" || !next.startsWith("/login?verified=1")))
        return failure(400);
      const callback = new URL("/callback", url.origin);
      if (op !== "forgot") callback.searchParams.set("flow", "verification");
      callback.searchParams.set("next", next);
      target.searchParams.set("redirect_to", callback.href);
    }
    const result = await fetch(target, {
      method: "POST",
      headers: { apikey: anonKey, "Content-Type": "application/json", "X-Supabase-Api-Version": "2024-01-01" },
      body: JSON.stringify({
        email, gotrue_meta_security,
        ...(op === "login" || op === "signup" ? { password } : {}),
        ...(op !== "login" ? { code_challenge, code_challenge_method } : {}),
        ...(op === "resend" ? { type: "signup" } : {}),
      }),
      signal: AbortSignal.timeout(12000), cache: "no-store", redirect: "error",
    });
    if (!result.ok) {
      const error = await result.json().catch(() => null);
      const code = error?.code ?? error?.error_code;
      if (result.status === 429) return failure(429, "over_request_rate_limit");
      if (code === "captcha_failed" || code === "weak_password" || code === "email_not_confirmed")
        return failure(400, code);
      if (result.status >= 500) return failure(503);
      if (op === "login") return failure(400, "invalid_credentials");
      if (["user_already_exists", "email_exists", "user_not_found"].includes(code))
        return Response.json({}, { headers });
      return failure(400);
    }
    const data = await result.json();
    if (op !== "login" && !data?.access_token) return Response.json({}, { headers });
    return Response.json(data, { headers });
  } catch {
    return failure(503);
  }
}
