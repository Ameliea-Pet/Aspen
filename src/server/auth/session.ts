import "server-only";
import { cache } from "react";

import { createSupabaseServerClient } from "@/lib/supabase/server-client";

// React memoizes these reads only within the current server render.
export const getCurrentUser = cache(async function getCurrentUser() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user }, error,
  } = await supabase.auth.getUser();

  if (error && (error.status === 429 || (error.status ?? 0) >= 500 || error.name === "AuthRetryableFetchError")) {
    throw new Error("Session verification temporarily unavailable.");
  }
  return user;
});

export function isEmailVerified(user: { email_confirmed_at?: string | null } | null | undefined) {
  return Boolean(user?.email_confirmed_at);
}

export const getCurrentProfile = cache(async function getCurrentProfile() {
  const user = await getCurrentUser();

  if (!user) return null;

  const supabase = await createSupabaseServerClient();
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("id, email, display_name, role, avatar_url")
    .eq("id", user.id)
    .maybeSingle();

  if (error) throw new Error("Profile lookup temporarily unavailable.");
  return profile ? { user, profile } : { user, profile: null };
});
