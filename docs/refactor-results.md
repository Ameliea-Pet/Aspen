# Ameliea refactor implementation and release notes

Branch `dev/refactors` starts at `283adce`. The [original review](refactor-review.md) records the affected lines at that revision, the severity, causes, impacts and priorities. All five phases are represented below. This is a local change set for review. No merge, push, shared database changes or deployment were performed.

## Changes by phase

| Phase and review IDs | Main files | Result |
| --- | --- | --- |
| 1 · C1, H4 | `package.json`, `pnpm-lock.yaml`, `Dockerfile`, `.github/workflows/docker-publish.yml` | Pinned pnpm 12.10.0. The image workflow passes the public Turnstile site key and stops if required and absent. |
| 2 · H1 | `src/components/listing/listing-page.tsx`, `src/features/tenancy/{submit-documents,application-documents,schemas,types}.ts`, tenancy queries and media actions | Preflight document metadata. Preserve one pending application, match active private assets once per selected filename and allow retry of missing files or just the linking step. Keep file bytes in memory. Admin review distinguishes incomplete uploads and permits rejection. |
| 2 · H2, H3, M4 | `supabase/migrations/0049_refactor_integrity.sql`, `src/features/tenancy/api/{actions,photo-cleanup}.ts`, `src/app/tenant-dashboard/services/page.tsx` | Owner-scoped transactions save the existing business with its location, replace amenities under a row lock and delete service records with their cleanup keys. Database approval still creates the business. Cleanup checks remaining references before R2 removal and retries after deletion and on Services visits. |
| 3 · H5, H6 | `src/app/tenant-dashboard/analytics/page.tsx`, `src/features/tenant-dashboard/components/{services-view,service-form-sheet}.tsx`, `src/features/tenancy/duration.ts` | Real lifetime appointment totals and service status counts replace invented revenue, engagement and conversion. Service duration parsing is shared between validation, preview and save. Existing bookings and historical durations are untouched. |
| 3 · M1–M3 | `src/proxy.ts`, `src/server/auth/session.ts`, provider guard, `src/app/error.tsx`, appointment queries, schemas, schedule, customer and tenant pages | Transient checks produce retryable errors. Verified server requests avoid a second provider lookup on mount. Invalid appointment rows are counted without logging their payloads. Reconnect refreshes the tenant snapshot. Upcoming customer visits must be confirmed and in the future, with Manila time for legacy rows. |
| 4 · M5, M6 | `src/lib/supabase/pages.ts`, tenancy, appointment and admin queries, `src/app/admin/provider-applications/` | Stable pages and grouped media lookups limit URL size. The admin queue displays 20 rows per page. Each document request verifies the admin, owner, application, active private asset and key before issuing a 60-second link. No storage signing occurs during queue rendering. |
| 4 · M7, M8 | `src/features/notifications/`, `0049`, role and database fixtures | Persist recipient- and audience-scoped read markers, including the status for customer appointments. Keep completed batches on a partial failure. Preserve the staff contract below. |
| 4 · M9 | `src/components/ui/{sheet,dialog,alert-dialog}.tsx`, authentication, receipt and photo dialogs | Existing Base UI primitives manage focus, Escape and scroll containment. Dialog labels and sheet titles are accessible. The receipt form retains its in-flight dismissal guard. |
| 4 · M10, M11 | `src/server/geocode.ts`, geocoding routes, discovery search, listing wizard, `tests/run-browser.cjs`, `.github/workflows/browser-tests.yml` | Per-caller limits still run on every search. Matching lookups share one in-flight request and successful results for up to one hour within a process. The shared upstream limiter runs on misses. Browser CI requires an installed browser, tools and built CSS. |
| 5 · L1–L4 | Legacy routes under `src/app`, appointment and dashboard fixtures, catalog invalidation, service image components and registration helpers | Redirect 12 supported aliases. Remove unused empty files, two production fixture modules, the misspelled dashboard scaffold, the placeholder billing cron page and the obsolete category/city catch-all. Refresh canonical routes. Lazy-load offscreen service thumbnails and retain original URLs for local previews and restricted photos. Extract document coordination while keeping the existing Zustand draft. |

## Access and deployment

1. Confirm that migration number 0049 is unused by the separate admin project. Apply [0049](../supabase/migrations/0049_refactor_integrity.sql) **after 0048 and before deploying this code**, first on staging. It adds a manifest, approval guard, transactional functions, cleanup queue and read acknowledgements. It backfills pending selections that still contain filenames. It does not replace the shared staff or quota helpers. Leave the existing 0046 operation in place.
2. Use verified test accounts to confirm the shared database contract. Customers manage their own applications and read markers. Providers manage their own approved businesses. The marketplace admin area still requires the exact verified `admin` role. A verified `super_admin` can satisfy database `is_admin()` with 0046 installed. Staff management remains in the separate project. Neither staff role inherits the provider dashboard. The separate review app should display incomplete documents and handle an approval refusal gracefully.
3. Confirm server-only Supabase service-role and R2 credentials for private documents and cleanup. Check the existing legacy bucket fallback with a known historical file. Check the GitHub variables `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `TURNSTILE_REQUIRED=true` where CAPTCHA is enforced. Never pass a secret Turnstile key to the browser build.
4. On staging, interrupt an upload, resume it, approve the completed application, and check correct billing enrollment. Repeat an amenities edit from two independent sessions. Exercise a failed R2 delete and verify its queued key disappears after a successful retry. Check the queue for aged entries and verify newly published service images from a signed-out session.
5. For rollback, revert the application release first. Preserve the additive database objects and outstanding cleanup work. Review any database reversal with the shared admin maintainer before removing data or changing the approval guard.

## Validation

| Check | Result |
| --- | --- |
| Frozen pnpm install with scripts disabled and registry audit | Passed. The repeat audit reported no known advisories. |
| ESLint, TypeScript and Git whitespace checks | Passed |
| `npm test` | 128 passed, 0 failed. Two browser-only cases were skipped here and ran in the dedicated suite. |
| `npm run test:browser` | 36 passed, 0 skipped. Includes overlapping photo tests. |
| `npm run build` | Passed with Next.js 16.4.6 and webpack. All 29 static pages generated. The build needs Google Fonts network access. |
| Local production HTTP checks | 12 aliases redirected correctly, two obsolete public routes returned 404 and subscriptions returned 200. The removed admin cron placeholder is absent from the route manifest. The admin guard redirects guests to login before route resolution. |

The main fixtures use local PostgreSQL via PGlite, mocked external services and isolated Chrome sessions. No customer or production tenant records were used.

- Database tests run 0049 twice, reject duplicate pending applications, protect incomplete uploads, verify final approval, and check profile/location rollback, amenities replacement, owner isolation, cleanup enqueueing and notification privacy. The shared 0046 test uses fixture prerequisites for the external admin schema.
- In the capped pagination fixture, 1,001 rows were retrieved in seven requests under a simulated 150-row cap. Failed later pages returned an error. Three simultaneous or repeated city lookups charged three caller checks and one upstream permit.
- Browser checks exercise a mobile and desktop Turnstile fixture, both chat roles, 26 skeleton layouts at four widths, dashboard states at five widths, photo caching and a keyboard-driven sheet with nested confirmation at 390, 768 and 1,366 pixels. The photo fixture measured zero repeat metadata or byte requests against one of each in its baseline. These measurements describe local fixtures only.
- For browser reproduction, run `npm run build`, set `BROWSER_TOOLS` to a separate absolute `node_modules` directory with Playwright 1.66.1 and esbuild 0.28.2, and run `npm run test:browser`. Use Chrome on Windows or install Playwright Chromium on Linux. Set `CHAT_BROWSER_EXECUTABLE` for another local Chrome binary. The fast test command can skip browser-dependent checks.

## Remaining considerations

- Inactive owners may leave queued work until the next Services visit. Consider a monitored scheduled worker for large backlogs. Historical one-minute durations require owner confirmation. A missing original file can be replaced by a valid document with the same filename, or an administrator can reject the pending application for resubmission.
- Pagination preserves whole-list filtering, so total memory still scales with the number of matching rows. Recheck real dataset sizes and offset consistency under sustained concurrent writes. The geocoding cache is bounded to 256 results per instance.
- The review did not establish a render-time benefit for splitting all wizard subscriptions. Retain the single draft and profile a representative onboarding session before further restructuring. The SQL fixture uses a single PGlite connection and does not simulate a production multi-session load test.
- Confirm old external bookmarks and any undocumented scheduled jobs before rollout. Hosted Supabase, R2, the separate admin app, Jenkins, GitHub Actions and real Turnstile issuance require environment-specific validation.
