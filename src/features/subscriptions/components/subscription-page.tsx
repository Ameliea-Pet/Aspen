"use client";

import { Check } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { AmelieaLogo } from "@/components/brand/ameliea-logo";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { subscriptionPlans } from "../data/plans";

export function SubscriptionPage() {
  const router = useRouter();

  const getStartedPath = (planName: string) =>
    `/list-your-business?plan=${encodeURIComponent(planName.toLowerCase())}`;

  return (
    <main className="min-h-screen bg-white text-[#171817]">
      <header className="border-b border-[#e5e8e5]">
        <div className="mx-auto flex min-h-16 max-w-7xl items-center justify-between gap-4 px-5 sm:px-8 lg:px-10">
          <Link
            href="/"
            className="inline-flex min-h-10 items-center rounded-full px-4 text-sm font-semibold text-[#3c6355] transition-colors hover:bg-[#f1f6f3]"
          >
            Back to Ameliea
          </Link>
          <Link
            href="/"
            className="flex items-center gap-2 rounded-md text-lg font-bold tracking-tight text-[#3c6355] outline-none transition-colors hover:text-[#2f5044] focus-visible:ring-2 focus-visible:ring-[#3c6355]/40 sm:text-xl"
            aria-label="Ameliea home"
          >
            <AmelieaLogo size={36} decorative className="size-9" />
            <span>Ameliea</span>
          </Link>
        </div>
      </header>

      <section className="mx-auto max-w-7xl px-5 pb-16 pt-12 sm:px-8 sm:pt-16 lg:px-10 lg:pb-24">
        <div className="mx-auto max-w-3xl text-center">
          <p className="text-sm font-bold uppercase tracking-[0.22em] text-[#d6794f]">
            Business listing
          </p>
          <h1 className="mt-4 text-4xl font-bold tracking-[-0.04em] text-[#3c6355] sm:text-5xl lg:text-6xl">
            Choose a plan that fits your business
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-7 text-[#69716c] sm:text-lg">
            Start with a free listing, then unlock the tools your pet-service
            business needs as it grows.
          </p>

          <p className="mt-4 text-sm text-slate-600">
            Monthly plans activate after business approval.
          </p>
        </div>

        <div className="mt-12 grid gap-6 md:grid-cols-2 xl:grid-cols-4">
          {subscriptionPlans.map((plan) => (
            <Card
              key={plan.name}
              className={`relative flex flex-col rounded-2xl p-6 shadow-[0_8px_28px_rgba(60,99,85,0.08)] transition-transform hover:-translate-y-1 ${plan.highlighted ? "border-[#3c6355] bg-[#f6faf7]" : "border-[#dfe5e1] bg-white"}`}
            >
              {plan.badge ? (
                <span className="absolute right-5 top-5 rounded-full bg-[#d6794f] px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-white">
                  {plan.badge}
                </span>
              ) : null}
              <div className="min-h-24 text-left">
                <div className="text-sm font-semibold text-[#69716c]">
                  {plan.name}
                </div>
                <p className="mt-3 text-3xl font-bold text-[#3c6355]">
                  {plan.price}
                  <span className="ml-1 text-sm font-medium text-[#7c8780]">
                    /month
                  </span>
                </p>
              </div>
              <p className="mt-4 min-h-12 text-left text-sm leading-5 text-[#7c8780]">
                {plan.description}
              </p>
              <Button
                type="button"
                onClick={() => router.push(getStartedPath(plan.name))}
                variant={plan.highlighted ? "default" : "outline"}
                className={`mt-6 min-h-11 w-full rounded-xl ${plan.highlighted ? "bg-[#3c6355] text-white hover:bg-[#2f5044]" : "border-[#3c6355] text-[#3c6355] hover:bg-[#eef5f0]"}`}
              >
                {plan.cta}
              </Button>
              <ul className="mt-7 space-y-3 border-t border-[#e5eae6] pt-6 text-left text-sm text-[#5f6963]">
                {plan.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-2">
                    <Check
                      size={16}
                      className="mt-0.5 shrink-0 text-[#3c6355]"
                    />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      </section>
    </main>
  );
}
