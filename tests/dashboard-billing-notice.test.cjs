/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const load = require("./load-source.cjs");
const { dashboardBillingNotice: notice } = load(
  "src/features/billing/dashboard-notice.ts",
);
const base = {
  subscription: { renew: true, due_on: "2026-12-12", renewal_php: 999 },
  invoice: {
    id: "current",
    status: "open",
    due_on: "2026-12-12",
    amount_php: 999,
    credited_php: 0,
  },
  payment: null,
  access: true,
  failed: false,
};

test("reminders start seven days before due, including singular day and due today", () => {
  assert.equal(notice(base, "2026-12-04"), null);
  assert.match(notice(base, "2026-12-05").message, /in 7 days/);
  assert.match(notice(base, "2026-12-11").message, /in 1 day\./);
  assert.match(notice(base, "2026-12-12").message, /due today/);
  assert.equal(notice(base, "2026-12-12").onHold, false);
});
test("database denial produces On Hold and preserves actual partial invoice balance", () => {
  const n = notice(
    {
      ...base,
      access: false,
      invoice: { ...base.invoice, credited_php: 100.25 },
    },
    "2026-12-13",
  );
  assert.equal(n.kind, "hold");
  assert.equal(n.amount, 898.75);
  assert.equal(n.action, "Settle Payment");
  assert.match(n.message, /account is currently on hold/);
});
test("only the current invoice receipt suppresses the payment request; pending does not lift a hold", () => {
  const data = {
    ...base,
    access: false,
    payment: { invoice_id: "current", status: "pending" },
  };
  assert.equal(notice(data).kind, "pending");
  assert.equal(notice(data).onHold, true);
  assert.equal(notice(data).action, "View payment status");
  assert.equal(
    notice({ ...data, payment: { invoice_id: "old", status: "pending" } }).kind,
    "hold",
  );
  assert.equal(
    notice({ ...data, payment: { invoice_id: "current", status: "rejected" } })
      .kind,
    "hold",
  );
  assert.equal(
    notice({ ...data, payment: { invoice_id: "current", status: "paid" } })
      .kind,
    "hold",
  );
});
test("verified settlement with next cycle and active access clears the hold notice", () => {
  assert.equal(
    notice(
      {
        ...base,
        subscription: { ...base.subscription, due_on: "2027-01-12" },
        invoice: { ...base.invoice, id: "next", due_on: "2027-01-12" },
        payment: { invoice_id: "current", status: "paid" },
      },
      "2026-12-13",
    ),
    null,
  );
});
test("free, unenrolled, cancelled, and failed reads never fabricate a payment demand", () => {
  assert.equal(notice({ ...base, subscription: null, invoice: null }), null);
  assert.equal(
    notice({
      ...base,
      subscription: { renew: true, due_on: null, renewal_php: 0 },
      invoice: null,
    }),
    null,
  );
  assert.equal(
    notice({
      ...base,
      subscription: { ...base.subscription, renew: false },
      invoice: null,
    }),
    null,
  );
});
test("expired cancelled subscription has renewal guidance, not an invented debt", () => {
  const n = notice({
    ...base,
    access: false,
    subscription: { ...base.subscription, renew: false },
    invoice: null,
  });
  assert.equal(n.kind, "hold");
  assert.equal(n.amount, null);
  assert.match(n.message, /term has ended/);
  assert.equal(notice({ ...base, failed: true }).kind, "unavailable");
  assert.equal(notice({ ...base, access: null }).kind, "unavailable");
});
test("paid workspace fails closed and redirects held tenants using the database decision", async () => {
  let result = { data: false, error: null };
  const { PaidWorkspace } = load(
    "src/features/billing/components/paid-workspace.tsx",
    {
      "@/features/tenant-dashboard/overview-data": {
        getDashboardBusiness: async () => ({ data: { id: "own" } }),
      },
      "../api/queries": {
        getBillingAccess: async (id) => {
          assert.equal(id, "own");
          return result;
        },
      },
      "next/navigation": {
        redirect: (path) => {
          throw new Error("Redirect:" + path);
        },
      },
    },
  );
  await assert.rejects(
    PaidWorkspace({ children: "workspace" }),
    /Redirect:\/tenant-dashboard\/billing/,
  );
  result = { data: null, error: null };
  await assert.rejects(
    PaidWorkspace({ children: "workspace" }),
    /verify billing access/,
  );
  result = { data: true, error: new Error("database unavailable") };
  await assert.rejects(
    PaidWorkspace({ children: "workspace" }),
    /verify billing access/,
  );
  result = { data: true, error: null };
  assert.equal(await PaidWorkspace({ children: "workspace" }), "workspace");
});
test("catalog reevaluates visibility on subsequent requests instead of retaining shared authorization results", async () => {
  let visible = true;
  const { getPublishedBusiness, getPublishedBusinessCards } = load(
    "src/features/tenancy/api/public-catalog.ts",
    {
      react: { cache: (fn) => fn },
      "./queries": {
        getPublishedBusiness: async () =>
          visible ? { slug: "business" } : null,
        getPublishedBusinessCards: async () =>
          visible ? [{ slug: "business" }] : [],
        getPublishedBusinessServices: async () => [],
      },
    },
  );
  assert.ok(await getPublishedBusiness("business"));
  visible = false;
  assert.equal(await getPublishedBusiness("business"), null);
  assert.deepEqual(await getPublishedBusinessCards(), []);
  visible = true;
  assert.equal((await getPublishedBusinessCards()).length, 1);
});
