# Billing reminders and account holds

The dashboard shows reminders from seven days before the invoice due date through
the due date. Billing dates use Asia/Manila. The due date is inclusive: a billing
hold begins on the following day, with no additional grace period under the
existing policy.

## Source of truth

`public.billing_access(business_id)` evaluates the subscription's effective due
date and scheduled Free-plan transition on every database request. `On Hold` is
the application label for a denied billing entitlement; it is not a new
publication status or a separately writable account flag. No scheduled job or
dashboard visit is needed to activate a hold. This avoids a stored status becoming
out of sync with billing dates or verified payments.

Existing businesses without enrolled subscriptions remain unaffected until an
administrator confirms their plan and first due date. Free plans do not trigger
payment reminders. Turning off renewal ends paid access after the current term;
the dashboard explains renewal options rather than inventing an unpaid invoice.

## Enforcement and recovery

- Restrictive RLS policies hide held businesses and services from anonymous users
  and other customers. Owner/admin management reads remain available.
- Public catalog queries use request-scoped caching only. Public profiles are
  dynamic, so a new request, including a direct or saved link, rechecks RLS.
  Search, directory cards, wishlist results and map markers share the catalog.
- The booking trigger rejects held businesses even when submitted through the
  Supabase API or a previously opened booking page. It validates the business and
  selected published services, and also checks changed schedules and targets.
- Authorized cancellation of existing appointments remains available. Existing
  appointments, reviews, invoices, services and publication states are retained.
- Dashboard, billing, receipt upload and `/help` remain accessible during a hold.
  Paid workspace routes check the database entitlement and fail closed on errors.
- A pending receipt displays verification status, not another payment request.
  It does not restore access. Rejection and approved partial payments leave the
  hold in place until the invoice is fully settled.
- The existing administrator-only `review_billing_payment` transaction credits the
  invoice and advances subscription coverage on full settlement. Eligible
  previously published listings become visible on the next request. Independent
  admin restrictions, drafts and unpublished services remain unchanged.

Visible dashboards refresh server billing state approximately once per minute
and on returning to a stale tab. Already-rendered pages or previously downloaded
images cannot be recalled from a customer's device; new reads and booking writes
are subject to current authorization.

## Deployment

Apply `supabase/migrations/0039_billing_hold_booking_guard.sql` after migrations
0036–0038, then deploy the application changes. The migration is transactional and
can be rerun. It updates policies and the booking guard without modifying tenant
records or requiring a new cron job. Do not disable the existing RLS policies or
security triggers.

The separate administrator application must continue using the existing
`review_billing_payment` RPC. Directly changing a payment row is not a substitute
for its invoice-credit and subscription-renewal transaction.

## Verification

`node --test tests/dashboard-billing-notice.test.cjs tests/billing-proofs.test.cjs`
covers reminder boundaries, pending/rejected/partial payments, actual balances,
unavailable data, and server-side workspace denial.

Set `PGLITE_MODULE` to an installed `@electric-sql/pglite` module and run
`node tests/chats.sql.test.cjs` for the isolated PostgreSQL integration suite. It
includes billing enrollment, expiry, partial settlement, tenant isolation,
customer/anonymous listing visibility, forged bookings, cancellations, receipt
submission during a hold and administrator-only restoration. It does not modify
the live Supabase database.
