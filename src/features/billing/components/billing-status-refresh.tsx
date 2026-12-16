"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

// Refresh server-owned billing state while the dashboard is visible. This also
// picks up admin decisions and Manila midnight without trusting the client clock.
export function BillingStatusRefresh() {
  const router = useRouter();
  useEffect(() => {
    let lastRefresh = Date.now();
    const refresh = () => {
      if (
        document.visibilityState !== "visible" ||
        Date.now() - lastRefresh < 60_000
      )
        return;
      lastRefresh = Date.now();
      router.refresh();
    };
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [router]);
  return null;
}
