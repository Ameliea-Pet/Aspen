"use client";

import { useRouter } from "next/navigation";
import { safeReturnPath } from "@/features/auth/return-path";
import { AuthForm } from "@/features/auth/components/auth-form";
import { AmelieaLogo } from "@/components/brand/ameliea-logo";

export function ProviderLoginPage() {
  const router = useRouter();

  return (
    <main className="min-h-screen bg-[#f7faf8] px-4 py-8 text-[#171817] sm:px-6 sm:py-12">
      <div className="mx-auto w-full max-w-md">
        <section className="rounded-2xl border border-[#dfe8e2] bg-white p-5 shadow-sm sm:p-8">
          <div className="mb-6 flex justify-center">
            <AmelieaLogo size={52} className="size-[52px]" />
          </div>
          <h1 className="text-3xl font-bold">Let&apos;s sign you in.</h1>
          <p className="mt-2 mb-6 text-sm text-[#69736d]">Welcome back.</p>
          <AuthForm
            mode="login"
            onSubmitSuccess={() => {
              const nextPath =
                typeof window !== "undefined"
                  ? new URLSearchParams(window.location.search).get("next")
                  : null;
              router.replace(safeReturnPath(nextPath, "/tenant-dashboard"));
            }}
          />
        </section>
      </div>
    </main>
  );
}
