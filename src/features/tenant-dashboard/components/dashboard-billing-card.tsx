import Link from "next/link";
import { ArrowUpRight, WalletCards } from "lucide-react";
import { Card } from "@/components/ui/card";
import { IconTile } from "@/components/ui/icon-tile";
import { buttonVariants } from "@/components/ui/button";
import { billingDateLabel, money } from "@/features/billing/mappers";
import { invoiceNumber, invoicePath } from "@/features/billing/invoice";
import {
  dashboardBillingSummary,
  type DashboardBilling,
} from "../dashboard-billing";

const tones = {
  neutral: "bg-[#e8f5ef] text-[#315447]",
  warning: "bg-amber-50 text-amber-800",
  danger: "bg-red-50 text-red-700",
};

export function DashboardBillingCard({
  billing,
}: {
  billing: DashboardBilling;
}) {
  const { subscription: s, invoice: i } = billing;
  const summary = dashboardBillingSummary(billing);
  return (
    <Card className="min-w-0 overflow-hidden bg-white shadow-none">
      <div className="flex items-center gap-3 border-b p-5 sm:px-6">
        <IconTile icon={WalletCards} />
        <div>
          <h2 className="text-lg font-semibold tracking-tight">
            Billing overview
          </h2>
          <p className="text-sm text-slate-500">Your plan and next payment</p>
        </div>
      </div>
      <div className="space-y-5 p-5 sm:p-6">
        {billing.subscriptionFailed ? (
          <p role="alert" className="text-sm leading-6 text-slate-600">
            Subscription details could not be loaded. Open billing to try again.
          </p>
        ) : !s || !summary.state ? (
          <div className="space-y-2 text-sm leading-6 text-slate-600">
            <p className="font-semibold text-slate-900">
              Billing is not set up yet
            </p>
            <p>
              Your subscription and first payment date will appear after
              enrollment is confirmed.
            </p>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                  Current plan
                </p>
                <p className="mt-1 break-words text-xl font-semibold">
                  {s.plan}
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  {money(s.monthly_php)} / month
                </p>
              </div>
              <span
                className={`rounded-full px-2.5 py-1 text-xs font-semibold ${summary.state.suspended ? tones.danger : tones.neutral}`}
              >
                {summary.state.status}
              </span>
            </div>
            <div className="rounded-xl border border-[#dce8e1] bg-[#f4f8f5] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium text-[#3c6355]">Amount due</p>
                <span
                  className={`rounded-full px-2.5 py-1 text-xs font-semibold ${tones[summary.tone]}`}
                >
                  {summary.status}
                </span>
              </div>
              <p className="mt-3 break-words text-3xl font-semibold tracking-tight tabular-nums text-[#315447]">
                {summary.balance === null
                  ? "Unavailable"
                  : money(summary.balance)}
              </p>
              <p className="mt-2 text-sm text-[#3c6355]">
                {summary.due ? (
                  <>
                    Payment due{" "}
                    <time dateTime={summary.due} className="font-semibold">
                      {billingDateLabel(summary.due)}
                    </time>
                  </>
                ) : billing.invoiceFailed ? (
                  "Payment date unavailable"
                ) : (
                  "No payment scheduled"
                )}
              </p>
              {summary.timing && (
                <p
                  className={`mt-1 text-sm font-semibold ${summary.overdue ? "text-red-700" : "text-[#315447]"}`}
                >
                  {summary.timing}
                </p>
              )}
            </div>
            {billing.invoiceFailed || billing.paymentFailed ? (
              <p role="alert" className="text-sm leading-6 text-slate-600">
                {billing.invoiceFailed
                  ? "The current invoice could not be loaded."
                  : "Payment verification status could not be loaded."}{" "}
                Open billing to retry.
              </p>
            ) : i ? (
              <dl className="space-y-3 text-sm">
                <div>
                  <dt className="text-slate-500">Billing period</dt>
                  <dd className="mt-1 font-medium">
                    {billingDateLabel(i.period_start)} –{" "}
                    {billingDateLabel(i.period_end)}
                  </dd>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <dt className="text-slate-500">Invoice</dt>
                  <dd>
                    <Link
                      href={invoicePath(i.id)}
                      className="rounded font-medium text-[#3c6355] underline underline-offset-4 focus-visible:outline-2"
                    >
                      {invoiceNumber(i)}
                    </Link>
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="text-sm leading-6 text-slate-600">
                {summary.scheduled
                  ? `Your next invoice has not been issued. The scheduled renewal is ${money(s.renewal_php)}.`
                  : s.monthly_php === 0
                    ? "Your plan has no recurring payment."
                    : s.due_on
                      ? `Renewal is off. Your current term runs through ${billingDateLabel(s.due_on)}.`
                      : "There is no open invoice."}
              </p>
            )}
            {s.upcoming_plan && s.upcoming_on && (
              <p className="border-t pt-4 text-sm text-slate-600">
                Next plan:{" "}
                <strong className="font-medium text-slate-900">
                  {s.upcoming_plan}
                </strong>{" "}
                from {billingDateLabel(s.upcoming_on)}.
              </p>
            )}
            {summary.state.suspended && (
              <p className="text-sm leading-6 text-red-700">
                Subscription access is suspended. Review your billing details to
                see the renewal options.
              </p>
            )}
          </>
        )}
        <Link
          href="/tenant-dashboard/billing"
          className={buttonVariants({
            variant: "outline",
            className: "w-full justify-between border-[#cbdcd2] text-[#3c6355]",
          })}
        >
          Manage billing <ArrowUpRight aria-hidden="true" className="size-4" />
        </Link>
      </div>
    </Card>
  );
}
