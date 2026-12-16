import { cycleState } from "@/features/billing/mappers";
import { invoiceStatus, outstanding } from "@/features/billing/invoice";
import type { Invoice, Payment, Subscription } from "@/features/billing/types";
import { manilaDate } from "@/features/tenant-calendar/dates";

export type DashboardBilling = {
  subscription: Subscription | null;
  invoice: Invoice | null;
  payment: Pick<
    Payment,
    "invoice_id" | "status" | "period_end" | "settles_invoice"
  > | null;
  subscriptionFailed: boolean;
  invoiceFailed: boolean;
  paymentFailed: boolean;
};

export function dashboardBillingSummary(
  data: DashboardBilling,
  today = manilaDate(),
) {
  const { subscription: s, invoice: i, payment: p } = data;
  const state = s && !data.subscriptionFailed ? cycleState(s, today) : null;
  const scheduled = Boolean(s?.renew && s.renewal_php > 0);
  const due = data.invoiceFailed
    ? null
    : (i?.due_on ?? (scheduled ? (s?.due_on ?? null) : null));
  const days = due
    ? Math.round((Date.parse(due) - Date.parse(today)) / 86400000)
    : null;
  const timing =
    days === null
      ? null
      : days < 0
        ? `${Math.abs(days)} ${days === -1 ? "day" : "days"} overdue`
        : days === 0
          ? "Due today"
          : `Due in ${days} ${days === 1 ? "day" : "days"}`;
  const matched = i && p?.invoice_id === i.id;
  let status = "No open invoice";
  if (data.invoiceFailed || data.paymentFailed) status = "Unavailable";
  else if (i) {
    status =
      matched && p?.status === "rejected"
        ? "Receipt rejected"
        : matched && p?.status === "pending"
          ? "Pending verification"
          : i.status === "open" && i.due_on < today
            ? "Overdue"
            : invoiceStatus(i, false, today);
  } else if (
    p?.status === "paid" &&
    p.settles_invoice &&
    p.period_end === s?.due_on
  )
    status = "Current term paid";
  else if (s?.monthly_php === 0 && !scheduled) status = "No payment required";
  else if (s && !scheduled) status = "No payment scheduled";
  const tone =
    status === "Receipt rejected" || status === "Overdue"
      ? "danger"
      : status === "Pending verification" || status === "Partially paid"
        ? "warning"
        : "neutral";
  return {
    state,
    due,
    timing,
    overdue: days !== null && days < 0,
    status,
    tone,
    scheduled,
    balance: data.invoiceFailed ? null : i ? outstanding(i) : 0,
  } as const;
}
