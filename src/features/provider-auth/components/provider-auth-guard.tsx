"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";

import { getSupabaseBrowserClient } from "@/lib/supabase/browser-client";

export function ProviderAuthGuard({ children, fallback }: { children: ReactNode; fallback?: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [status, setStatus] = useState<"unavailable" | "authenticated" | "signed-out" | "unverified">("authenticated");

  useEffect(() => {
    let active = true;
    let unsubscribe: () => void = () => {};

    Promise.resolve()
      .then(() => getSupabaseBrowserClient())
      .then((supabase) => {
        if (!active) return;
        // The server has already verified this request. Listen for later changes.
        const subscription = supabase.auth.onAuthStateChange((event, session) => {
          if (event === "INITIAL_SESSION") return;
          if (!active) return;
          if (!session?.user) setStatus("signed-out");
          else setStatus(session.user.email_confirmed_at ? "authenticated" : "unverified");
        });
        unsubscribe = () => subscription.data.subscription.unsubscribe();
      })
      .catch(() => {
        if (active) setStatus("unavailable");
      });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (status === "signed-out" || status === "unverified") {
      const error = status === "unverified" ? "&error=email_not_confirmed" : "";
      router.replace(
        `/login?next=${encodeURIComponent(pathname || "/tenant-dashboard")}${error}`,
      );
    }
  }, [pathname, router, status]);

  if (status === "unavailable") return <p role="alert">Session unavailable. <a className="underline" href={pathname}>Retry</a></p>;
  if (status !== "authenticated") {
    if (fallback) return fallback;
    return (
      <main className="grid min-h-screen place-items-center bg-[#f7faf8] px-6 text-center">
        <p className="text-sm text-[#69736d]">Checking provider access…</p>
      </main>
    );
  }

  return children;
}
