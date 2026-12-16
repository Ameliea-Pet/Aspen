import type { Invoice, Payment, Subscription } from "./types";
import { outstanding } from "./invoice";
import { manilaDate } from "@/features/tenant-calendar/dates";

export type BillingNoticeInput = {
  subscription: Subscription | null;
  invoice: Invoice | null;
  payment: Pick<Payment, "invoice_id" | "status"> | null;
  access: boolean | null;
  failed: boolean;
};

export function dashboardBillingNotice(
  data: BillingNoticeInput,
  today = manilaDate(),
) {
  const { subscription: s, invoice: i, payment: p } = data;
  const onHold = data.access === false;
  const base = {
    onHold,
    due: null as string | null,
    amount: null as number | null,
  };
  if (data.failed || data.access === null)
    return {
      ...base,
      kind: "unavailable" as const,
      title: "Billing status unavailable",
      message:
        "We could not verify your latest billing or payment details. Open Billing to retry, or contact support.",
      action: "Go to Billing",
    };
  const payable = i?.status === "open" && outstanding(i) > 0;
  const details = {
    ...base,
    due: payable ? i.due_on : null,
    amount: payable ? outstanding(i) : null,
  };
  if (payable && p?.invoice_id === i.id && p.status === "pending")
    return {
      ...details,
      kind: "pending" as const,
      title: "Payment pending verification",
      message: onHold
        ? "Your proof of payment is awaiting administrator review. Your account remains on hold until the outstanding invoice is fully settled and verified. You do not need to submit another receipt while this one is being reviewed."
        : "Your proof of payment is awaiting administrator review. You do not need to submit another receipt while this one is being reviewed.",
      action: "View payment status",
    };
  if (onHold)
    return {
      ...details,
      kind: "hold" as const,
      title: "Account On Hold",
      message: payable
        ? "Your account is currently on hold due to an outstanding subscription payment. Please settle your balance to restore your account access."
        : "Your subscription term has ended and your account is on hold. Review your renewal options in Billing or contact support to restore access.",
      action: payable ? "Settle Payment" : "Go to Billing",
    };
  if (!s?.renew || !s.due_on || s.renewal_php <= 0 || !payable) return null;
  const days = Math.round(
    (Date.parse(i.due_on) - Date.parse(today)) / 86400000,
  );
  if (days < 0 || days > 7) return null;
  return {
    ...details,
    kind: "reminder" as const,
    title:
      days === 0
        ? "Subscription payment due today"
        : "Upcoming subscription payment",
    message: `Your subscription payment is due ${days === 0 ? "today" : `in ${days} ${days === 1 ? "day" : "days"}`}. Please settle your payment to avoid service interruptions.`,
    action: "Settle Payment",
  };
}
