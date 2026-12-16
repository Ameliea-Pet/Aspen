import Link from "next/link";
import { AlertTriangle, Clock3, CalendarClock, CircleHelp } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import {
  dashboardBillingNotice,
  type BillingNoticeInput,
} from "../dashboard-notice";
import { billingDateLabel, money } from "../mappers";

const styles = {
  reminder: {
    icon: CalendarClock,
    colors: "border-amber-200 bg-amber-50 text-amber-950",
  },
  pending: { icon: Clock3, colors: "border-blue-200 bg-blue-50 text-blue-950" },
  hold: {
    icon: AlertTriangle,
    colors: "border-red-200 bg-red-50 text-red-950",
  },
  unavailable: {
    icon: CircleHelp,
    colors: "border-slate-200 bg-slate-50 text-slate-900",
  },
};

export function DashboardBillingNotice({
  billing,
}: {
  billing: BillingNoticeInput;
}) {
  const notice = dashboardBillingNotice(billing);
  if (!notice) return null;
  const { icon: Icon, colors } = styles[notice.kind];
  return (
    <section
      role={notice.kind === "hold" ? "alert" : "status"}
      aria-label="Subscription billing notice"
      className={`flex flex-col gap-4 rounded-xl border p-5 sm:flex-row sm:items-start ${colors}`}
    >
      <Icon aria-hidden="true" className="size-5 shrink-0 sm:mt-0.5" />
      <div className="min-w-0 flex-1 space-y-2">
        <h2 className="text-base font-semibold">{notice.title}</h2>
        <p className="max-w-3xl text-sm leading-6">{notice.message}</p>
        {notice.due && notice.amount !== null && (
          <p className="text-sm font-medium">
            Outstanding balance: {money(notice.amount)} · Due{" "}
            <time dateTime={notice.due}>{billingDateLabel(notice.due)}</time>
          </p>
        )}
        {notice.onHold && (
          <p className="text-sm">
            Billing, receipt submission, and customer support remain available.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-4 pt-1">
          <Link
            href="/tenant-dashboard/billing"
            className={buttonVariants({
              variant: "outline",
              className: "bg-white text-slate-900",
            })}
          >
            {notice.action}
          </Link>
          <Link
            href="/help"
            className="rounded text-sm font-medium underline underline-offset-4 focus-visible:outline-2"
          >
            Contact support
          </Link>
        </div>
      </div>
    </section>
  );
}
