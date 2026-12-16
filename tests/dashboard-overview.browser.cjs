/* eslint-disable @typescript-eslint/no-require-imports */
// Isolated presentation fixtures only; no test records are added to the application/database.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
if (!process.env.DASHBOARD_BROWSER_TOOLS) {
  console.log(
    "Set DASHBOARD_BROWSER_TOOLS to the existing Playwright node_modules directory.",
  );
  process.exit(0);
}
const { chromium } = require(
  path.join(process.env.DASHBOARD_BROWSER_TOOLS, "playwright"),
);
const loaded = new Map();
function load(file) {
  const filename = path.resolve(file);
  if (loaded.has(filename)) return loaded.get(filename);
  const output = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const loadedModule = { exports: {} };
  const localRequire = (name) => {
    if (name === "next/link")
      return {
        __esModule: true,
        default: ({ href, children, ...props }) =>
          React.createElement("a", { href, ...props }, children),
      };
    if (name.startsWith("@/") || name.startsWith(".")) {
      const base = name.startsWith("@/")
        ? path.resolve("src", name.slice(2))
        : path.resolve(path.dirname(filename), name);
      return load([base + ".ts", base + ".tsx"].find(fs.existsSync));
    }
    return require(name);
  };
  new Function("require", "module", "exports", output)(
    localRequire,
    loadedModule,
    loadedModule.exports,
  );
  loaded.set(filename, loadedModule.exports);
  return loadedModule.exports;
}

(async () => {
  const { DashboardOverview } = load(
    "src/features/tenant-dashboard/components/dashboard-overview.tsx",
  );
  const { DashboardContentSkeleton } = load(
    "src/components/loading/dashboard-skeletons.tsx",
  );
  const { DashboardBillingNotice } = load("src/features/billing/components/dashboard-billing-notice.tsx");
  const { CurrentPlanCard } = load("src/features/billing/components/current-plan-card.tsx");
  const { addDays, manilaDate } = load("src/features/tenant-calendar/dates.ts");
  const today = manilaDate();
  const row = (id) => ({
    id,
    service_name: "Wellness consultation",
    pet_name: "Milo",
    customer_name: "Test customer",
    starts_at: addDays(today, 1) + "T02:00:00Z",
  });
  const overview = {
    total: 124,
    activeServices: 8,
    unread: 2,
    pending: { rows: [row("p1"), row("p2")], count: 2 },
    upcoming: { rows: [row("u1"), row("u2"), row("u3")], count: 3 },
  };
  const billing = {
    subscription: {
      business_id: "test",
      plan: "Professional",
      monthly_php: 1999,
      renewal_php: 1999,
      due_on: addDays(today, 5),
      renew: true,
      upcoming_plan: null,
      upcoming_on: null,
    },
    invoice: {
      id: "invoice",
      number: 42,
      plan: "Professional",
      due_on: addDays(today, 5),
      status: "open",
      amount_php: 1999,
      credited_php: 500,
      period_start: addDays(today, 6),
      period_end: addDays(today, 35),
    },
    payment: null,
    subscriptionFailed: false,
    invoiceFailed: false,
    paymentFailed: false,
  };
  const emptyOverview = {
    total: 0,
    activeServices: 0,
    unread: 0,
    pending: { rows: [], count: 0 },
    upcoming: { rows: [], count: 0 },
  };
  const cases = {
    populated: { name: "Paw & Whisker Veterinary Clinic", overview, billing },
    empty: {
      name: "New business",
      overview: emptyOverview,
      billing: { ...billing, subscription: null, invoice: null },
    },
    failed: {
      name: "Business",
      overview: {
        total: null,
        activeServices: null,
        unread: null,
        pending: { rows: null, count: null },
        upcoming: { rows: null, count: null },
      },
      billing: { ...billing, invoiceFailed: true, paymentFailed: true },
    },
    overdue: {
      name: "Business",
      overview,
      billing: {
        ...billing,
        invoice: { ...billing.invoice, due_on: addDays(today, -4) },
        payment: { invoice_id: "invoice", status: "pending" },
      },
    },
    long: {
      name: "VeryLongBusinessName".repeat(12),
      overview,
      billing: {
        ...billing,
        subscription: {
          ...billing.subscription,
          plan: "VeryLongPlanName".repeat(10),
        },
      },
    },
    free: {
      name: "Free plan business",
      overview: emptyOverview,
      billing: {
        ...billing,
        invoice: null,
        subscription: {
          ...billing.subscription,
          plan: "Free",
          monthly_php: 0,
          renewal_php: 0,
          due_on: null,
        },
      },
    },
  };
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "ameliea-dashboard-ui-"),
  );
  const cssRoot = path.resolve(".next/static/css");
  const css = fs
    .readdirSync(cssRoot, { recursive: true })
    .filter((f) => f.endsWith(".css"))
    .map((f) => fs.readFileSync(path.join(cssRoot, f), "utf8"))
    .join("\n");
  const html = Object.fromEntries(
    Object.entries(cases).map(([key, props]) => [
      key,
      renderToStaticMarkup(React.createElement(React.Fragment, null,
        React.createElement(DashboardBillingNotice, { billing: { ...props.billing, access: key !== "overdue", failed: key === "failed" } }),
        React.createElement(DashboardOverview, { ...props, needsCover: key === "empty" }),
        React.createElement(CurrentPlanCard, { ...props.billing, overview: true, failed: props.billing.subscriptionFailed }),
      )),
    ]),
  );
  html.skeleton = renderToStaticMarkup(
    React.createElement(DashboardContentSkeleton),
  );
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    const body = html[req.url.slice(1)] ?? html.populated;
    res.end(
      `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><div class="tenant-dashboard mx-auto flex max-w-[1440px] bg-white text-[#171817]"><aside class="hidden w-64 shrink-0 border-r p-6 lg:block"><p class="text-xl font-semibold text-[#3c6355]">Ameliea</p><p class="mt-12 text-sm text-slate-500">Provider workspace</p><p class="mt-5 rounded-lg bg-[#e8f5ef] p-3 text-[#3c6355]">Dashboard</p></aside><main class="min-w-0 flex-1 p-5 sm:p-8 xl:p-10">${body}</main></div></body></html>`,
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      executablePath:
        process.env.DASHBOARD_BROWSER_EXECUTABLE ||
        "C:/Program Files/Google/Chrome/Application/chrome.exe",
    });
    const page = await browser.newPage();
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const name of Object.keys(html)) {
        await page.goto(`http://127.0.0.1:${server.address().port}/${name}`);
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          `${name} overflows at ${width}`,
        );
        if (name === "skeleton") {
          assert.equal(await page.locator('[role="status"]').count(), 1);
          continue;
        }
        for (const label of ["Pending requests", "Upcoming appointments", "Unread messages"])
          assert.equal(await page.getByRole("link", { name: new RegExp(label, "i") }).count(), 1);
        for (const suffix of ["appointments", "calendar", "billing", "chat"])
          assert.ok(
            await page.locator(`a[href="/tenant-dashboard/${suffix}"]`).count(),
          );
        if (name === "populated") {
          assert.ok(await page.getByText(/Outstanding balance:.*1,499/).count());
          await page.keyboard.press("Tab");
          assert.equal(
            await page.evaluate(() => document.activeElement.tagName),
            "A",
          );
          if ([390, 1440].includes(width))
            await page.screenshot({
              path: path.join(directory, `${name}-${width}.png`),
              fullPage: true,
            });
        }
        if (name === "overdue") {
          assert.ok(
            await page
              .getByText("Payment pending verification", { exact: true })
              .count(),
          );
          assert.ok(await page.getByRole("link", { name: "Contact support" }).count());
        }
      }
    }
    console.log(
      "Dashboard browser checks passed: 7 states across 5 viewport sizes, invoice balance, links, keyboard focus, and loading state.",
    );
    console.log("Screenshots: " + directory);
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
