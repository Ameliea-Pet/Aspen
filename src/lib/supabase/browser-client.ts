import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

import { getRequiredSupabaseConfig } from "./config";

let browserClient: SupabaseClient | undefined;

// Only intercept the four email operations. The SDK still owns the PKCE
// verifier, cookie storage, auth events, Google OAuth and token refresh.
export function emailAuthFetch(base: string): typeof fetch {
  const prefix = new URL(base.replace(/\/+$/, "") + "/auth/v1/");
  return (input, init) => {
    if (init?.method === "POST" && typeof input === "string" && input.startsWith(prefix.href)) {
      const target = new URL(input);
      const path = target.pathname.slice(prefix.pathname.length);
      const op = path === "token" && target.searchParams.get("grant_type") === "password" ? "login"
        : path === "recover" ? "forgot" : path === "signup" || path === "resend" ? path : null;
      if (op) {
        const query = new URLSearchParams({ op });
        const redirect = target.searchParams.get("redirect_to");
        if (redirect) query.set("redirect_to", redirect);
        return fetch("/api/auth/email?" + query, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: init.body, signal: init.signal, cache: "no-store", redirect: "error",
        });
      }
    }
    return fetch(input, init);
  };
}

export function getSupabaseBrowserClient() {
  if (!browserClient) {
    const { url, anonKey } = getRequiredSupabaseConfig();
    browserClient = createBrowserClient(url, anonKey, { global: { fetch: emailAuthFetch(url) } });
  }

  return browserClient;
}
