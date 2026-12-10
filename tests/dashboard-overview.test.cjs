/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const load = require("./load-source.cjs");
const { dashboardBillingSummary } = load(
  "src/features/tenant-dashboard/dashboard-billing.ts",
);
const today = "2026-12-05";
const subscription = {
  business_id: "owned",
  plan: "Basic",
  monthly_php: 999,
  renewal_php: 999,
  due_on: "2026-12-10",
  renew: true,
  upcoming_plan: null,
  upcoming_on: null,
};
const invoice = {
  id: "invoice",
  number: 7,
  business_id: "owned",
  plan: "Basic",
  status: "open",
  amount_php: 999,
  credited_php: 200,
  due_on: "2026-12-10",
  period_start: "2026-12-11",
  period_end: "2027-01-10",
};
const data = (overrides = {}) => ({
  subscription,
  invoice,
  payment: null,
  subscriptionFailed: false,
  invoiceFailed: false,
  paymentFailed: false,
  ...overrides,
});

test("dashboard uses invoice balance and its due date, not the plan price", () => {
  const result = dashboardBillingSummary(
    data({ invoice: { ...invoice, due_on: today } }),
    today,
  );
  assert.equal(result.balance, 799);
  assert.equal(result.status, "Partially paid");
  assert.equal(result.due, today);
  assert.equal(result.timing, "Due today");
});
test("receipt status belongs to the current invoice and never marks pending payments paid", () => {
  const payment = { invoice_id: "invoice", status: "pending" };
  assert.equal(
    dashboardBillingSummary(data({ payment }), today).status,
    "Pending verification",
  );
  assert.equal(dashboardBillingSummary(data({ payment }), today).balance, 799);
  assert.equal(
    dashboardBillingSummary(
      data({ payment: { ...payment, invoice_id: "another-invoice" } }),
      today,
    ).status,
    "Partially paid",
  );
  assert.equal(
    dashboardBillingSummary(
      data({ payment: { ...payment, status: "rejected" } }),
      today,
    ).status,
    "Receipt rejected",
  );
});
test("overdue and pending verification remain separate from the due-date urgency", () => {
  const overdue = data({ invoice: { ...invoice, due_on: "2026-12-01" } });
  assert.equal(dashboardBillingSummary(overdue, today).status, "Overdue");
  assert.equal(
    dashboardBillingSummary(overdue, today).timing,
    "4 days overdue",
  );
  const result = dashboardBillingSummary(
    { ...overdue, payment: { invoice_id: "invoice", status: "pending" } },
    today,
  );
  assert.equal(result.status, "Pending verification");
  assert.equal(result.overdue, true);
});
test("free, unenrolled and cancelled subscriptions do not invent invoices", () => {
  assert.equal(
    dashboardBillingSummary(data({ invoice: null, subscription: null }), today)
      .state,
    null,
  );
  const free = dashboardBillingSummary(
    data({
      invoice: null,
      subscription: {
        ...subscription,
        plan: "Free",
        monthly_php: 0,
        renewal_php: 0,
        due_on: null,
      },
    }),
    today,
  );
  assert.equal(free.status, "No payment required");
  assert.equal(free.balance, 0);
  assert.equal(free.due, null);
  const cancelled = dashboardBillingSummary(
    data({ invoice: null, subscription: { ...subscription, renew: false } }),
    today,
  );
  assert.equal(cancelled.status, "No payment scheduled");
  assert.equal(cancelled.due, null);
  const planned = dashboardBillingSummary(
    data({
      invoice: null,
      subscription: { ...subscription, monthly_php: 0, upcoming_plan: "Basic" },
    }),
    today,
  );
  assert.equal(planned.status, "No open invoice");
  assert.equal(planned.balance, 0);
});
test("billing failures never masquerade as zero debt or successful payment", () => {
  const result = dashboardBillingSummary(data({ invoiceFailed: true }), today);
  assert.equal(result.balance, null);
  assert.equal(result.due, null);
  assert.equal(result.status, "Unavailable");
  assert.equal(
    dashboardBillingSummary(data({ paymentFailed: true }), today).status,
    "Unavailable",
  );
  assert.equal(
    dashboardBillingSummary(data({ subscriptionFailed: true }), today).state,
    null,
  );
});

function database({ failed = false, unauthorized = false } = {}) {
  const calls = [];
  const db = {
    from(table) {
      const call = { table, filters: [] };
      calls.push(call);
      const query = {
        select(fields, options) {
          call.fields = fields;
          call.options = options;
          return query;
        },
        eq(key, value) {
          call.filters.push([key, value]);
          return query;
        },
        gte(key, value) {
          call.gte = [key, value];
          return query;
        },
        order() {
          return query;
        },
        limit(value) {
          call.limit = value;
          return query;
        },
        maybeSingle() {
          return Promise.resolve({
            data: { id: "owned", name: "Clinic" },
            error: null,
          });
        },
        then(resolve) {
          return Promise.resolve(
            failed
              ? { data: null, count: null, error: { message: "unavailable" } }
              : { data: [], count: 12, error: null },
          ).then(resolve);
        },
      };
      return query;
    },
    rpc(name, args) {
      calls.push({ name, args });
      return Promise.resolve({
        data: failed ? null : 4,
        error: failed ? {} : null,
      });
    },
  };
  const mocks = {
    react: { cache: (fn) => fn },
    "@/server/auth/guard": {
      requireRole: async (role) => {
        assert.equal(role, "provider");
        if (unauthorized) throw new Error("Forbidden");
        return { user: { id: "owner" } };
      },
    },
    "@/lib/supabase/server-client": {
      createSupabaseServerClient: async () => db,
    },
  };
  return {
    calls,
    mocks,
    api: load("src/features/tenant-dashboard/overview-data.ts", mocks),
  };
}
test("overview scopes every count/list to the authenticated business with bounded previews", async () => {
  const { calls, api } = database();
  const result = await api.getDashboardOverview("owned");
  assert.equal(result.pending.count, 12);
  assert.equal(result.upcoming.count, 12);
  assert.equal(result.unread, 4);
  assert.ok(
    calls[0].filters.some(
      ([key, value]) => key === "owner_id" && value === "owner",
    ),
  );
  for (const call of calls.filter((c) =>
    ["appointments", "business_services"].includes(c.table),
  )) {
    assert.ok(
      call.filters.some(
        ([key, value]) =>
          ["business_uuid", "business_id"].includes(key) && value === "owned",
      ),
    );
    if (!call.options.head) assert.equal(call.limit, 5);
  }
  const upcoming = calls.find((c) => c.gte);
  assert.equal(upcoming.gte[0], "starts_at");
  assert.ok(
    upcoming.filters.some(
      ([key, value]) => key === "status" && value === "Confirmed",
    ),
  );
  assert.deepEqual(calls.find((c) => c.name === "provider_unread_messages").args, { p_business_id: "owned" });
});
test("another business or unauthorized user cannot request dashboard metrics", async () => {
  const other = database();
  await assert.rejects(other.api.getDashboardOverview("other"), /verified/);
  assert.equal(other.calls.length, 1);
  const unauthorized = database({ unauthorized: true });
  await assert.rejects(
    unauthorized.api.getDashboardOverview("owned"),
    /Forbidden/,
  );
  assert.equal(unauthorized.calls.length, 0);
});
test("metric query failures remain unavailable instead of displaying zero", async () => {
  const { api } = database({ failed: true });
  const result = await api.getDashboardOverview("owned");
  assert.equal(result.pending.count, null);
  assert.equal(result.upcoming.count, null);
  assert.equal(result.upcoming.rows, null);
  assert.equal(result.unread, null);
});
test("current invoice query is tenant-scoped and does not fetch payment history", async () => {
  const { mocks, calls } = database();
  const { getCurrentInvoice } = load(
    "src/features/billing/api/queries.ts",
    mocks,
  );
  await getCurrentInvoice("owned");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].table, "tenant_invoices");
  assert.deepEqual(calls[0].filters, [
    ["business_id", "owned"],
    ["status", "open"],
  ]);
  assert.equal(calls[0].limit, 1);
});
