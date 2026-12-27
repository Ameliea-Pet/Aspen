# Ameliea repository review and approval plan

**Original review before approval** · `dev/refactors` · base `283adceac8d04b7a57e5d14a706262dfda14a315` · line references use that revision.

The working tree was clean on main. A fast-forward-only pull reported it current. The new branch started at the same commit as origin/main. The original review preceded the approved code changes. See [implementation and validation](refactor-results.md) for the current results.

## Decision summary

| Severity | Count | Action |
| --- | ---: | --- |
| Critical | 1 | Conditional toolchain advisory. Patch first. Exposure on individual build machines is unconfirmed. |
| High | 6 | Address partial writes, authentication packaging and incorrect business data before releasing affected workflows. |
| Medium | 11 | Correct state handling, access consistency, accessibility and scaling in focused changes. |
| Low | 4 | Remove verified dead paths, reduce unnecessary work and improve maintenance. |

P0 means the next isolated change. P1 means the first correctness fixes. P2 means focused follow-up work. P3 means cleanup after regression coverage. Evidence marked **local** used isolated logic or simulated failures. **Observed** means directly present in the checked-in code. **Conditional** means impact depends on the environment, data volume or policy. Severity measures potential impact, not the probability of an incident.

## Critical

**C1 · P0 · Conditional · pnpm install advisory**

`package.json:43`, `pnpm-lock.yaml:10–11`, `Dockerfile:7–11`, `Jenkinsfile:27–30`.

The registry audit returned one critical advisory for the project's pnpm 12.5.1 toolchain. [GHSA-jg5c-8mvg-5wph](https://github.com/advisories/GHSA-jg5c-8mvg-5wph) affects versions from 12.0.0 through versions before 12.10.0. The relevant conditions include the Rust install path, enabled global virtual store and fresh dependency resolution. Files outside the store could be written during installation. The local setting returned `undefined`, the repository does not opt in, and Jenkins and Docker use frozen installs. No evidence of compromised systems or an affected running Next.js endpoint. Pin a compatible patched 12.x in the manifest and Docker, regenerate only relevant lock metadata, confirm Jenkins resolves that version, repeat frozen install and audit. Avoid a broad dependency update.

## High

**H1 · P1 · Observed · Failed registration uploads cannot resume**

`src/components/listing/listing-page.tsx:243–289,392–393`, `src/features/tenancy/api/actions.ts:44–61`, `src/features/media/api/actions.ts:193–216`, `supabase/migrations/0017_tenancy.sql:9,28–30`.

The application becomes pending before identity files finish uploading. A failed upload or link leaves the pending row. The next submit refuses a pending application, and a reload displays the pending gate. The review queue can show incomplete files while the applicant cannot finish. Keep the one-pending constraint. Use the same owner-bound application ID to resume missing uploads and finalize once. Distinguish incomplete from ready in the review queue, preserve successful assets and support reselecting files after refresh. Coordinate the readiness check with the separate admin app. Never persist document bytes in web storage.

**H2 · P1 · Local · Service deletion can lose live photos**

`src/features/tenancy/api/actions.ts:231–256,259–295`, `src/features/tenant-dashboard/components/services-view.tsx:332–341,357–373`, `supabase/migrations/0018_media_assets.sql:9`.

Service and individual media deletes remove R2 objects before confirming the database change. A rejected database delete left the storage deletion first in an isolated call trace. Parallel deletes can partially succeed. Asset read errors also collapse into empty arrays. A failed operation can leave broken references or untracked files. Reject lookup errors, authorize and commit the exact records and cleanup keys together, then retry idempotent R2 cleanup. Preserve ownership checks and account for cascades. Reuse an existing durable cleanup path if available. Reordering calls alone does not cover a crash after commit.

**H3 · P1 · Local · Amenities replacement can erase the old list**

`src/features/tenancy/api/actions.ts:321–345`, `src/features/tenant-dashboard/components/profile-view.tsx:268–270`, `src/features/tenancy/schemas.ts:83–89`.

A delete commits separately from the insert. A simulated insert rejection followed an already successful delete. Concurrent saves can interleave. Replace the set in one database transaction scoped to the verified owner, serialize per business, validate unique IDs and keep an intentionally empty set valid. Retain quotas and RLS. Test rollback and two concurrent editors.

**H4 · P1 · Conditional · Published Docker image omits the Turnstile site key**

`.github/workflows/docker-publish.yml:43–46`, `Dockerfile:18–26`, `compose.yaml:9`, `src/features/auth/components/turnstile.tsx:6,69`, `src/app/api/auth/email/route.ts:59`.

Compose supplies the public key. The publishing workflow omits the corresponding build argument. The widget returns null without it. A published image can fail email authentication when Supabase requires CAPTCHA. Check the target environment, supply the public site key during the image build and fail that release job when CAPTCHA is required but configuration is missing. Keep the secret in Supabase. Verify the built client and a staging sign-in. See [Next.js build-time environment variables](https://nextjs.org/docs/app/guides/environment-variables) and [Supabase CAPTCHA](https://supabase.com/docs/guides/auth/auth-captcha).

**H5 · P1 · Observed · Tenants see invented performance numbers**

`src/app/tenant-dashboard/analytics/page.tsx:5–6`, `src/features/tenant-dashboard/components/dashboard-sidebar.tsx:82–83`, `src/app/tenant-dashboard/services/page.tsx:9–16`, `src/features/tenant-dashboard/components/services-view.tsx:33,92–104,189–197,426–428,462`.

Analytics shows 24 bookings, 68% conversion and ₱18,400 for every tenant. Services receives no analytics and converts missing metrics to zero. This can mislead business decisions. Keep measured zeros distinct from unavailable metrics. Display scoped appointment counts with a clear timeframe and hide unavailable metrics or mark them unavailable. Subscription receipts do not measure tenant revenue. Verify with two tenants, an empty dataset and a failed query.

**H6 · P1 · Local · Service duration silently changes units**

`src/features/tenant-dashboard/components/service-form-sheet.tsx:192,254–260`, `src/features/tenancy/schemas.ts:39`, `src/features/tenancy/api/actions.ts:132–134,221`, `supabase/migrations/0033_tenant_calendar.sql:21–46`.

The schema accepts free text and the parser takes the first integer. Both “1 hour” and “1 hr 30 min” became one minute. This changes customer-facing durations and future calendar blocks. Accept an explicit positive minute value or “By appointment”, parse supported hour expressions consistently, reject ambiguous values, and share the normalization between preview and save. Preserve stored appointments. Existing one-minute records cannot be corrected reliably without confirmation.

## Medium

**M1 · P1 · Local · Auth outages look like account restrictions**

`src/server/auth/session.ts:7–13,20–32`, `src/server/auth/guard.ts:7–16`, `src/proxy.ts:39–42,63–77`, `src/features/provider-auth/components/provider-auth-guard.tsx:20–35,45–54`.

A simulated profile read error returned the same null profile as a missing or restricted account. Proxy role errors can send users home. A rejected browser lookup can send them to login after the server already checked their account. Model signed-out, unverified, unavailable and denied outcomes separately. Fail closed with a retryable unavailable state for transient failures. Keep server authorization authoritative and use the client listener for session changes. Check expired cookies, profile restrictions, disconnects and recovery.

**M2 · P1 · Observed · Appointment errors appear as an empty inbox**

`src/app/tenant-dashboard/appointments/page.tsx:24–35`, `src/features/appointments/api/queries.ts:4–22,26–38`, `src/features/appointments/components/appointment-management-page.tsx:137–164`.

The server ignores the query error and supplies an empty array. The mapper casts status and the tenant filter silently drops invalid rows. Subsequent realtime events cannot reconstruct the missing initial list. Return a retryable read error separately from a true empty result. Validate the row shape once, record redacted counts for incompatible legacy records and refetch after reconnect. Verify an outage cannot masquerade as zero bookings.

**M3 · P1 · Local · Upcoming appointments include finished visits**

`src/features/appointments/components/customer-bookings-page.tsx:55–57,137–159`, `src/features/appointments/api/queries.ts:4–23`, `src/features/tenant-dashboard/overview-data.ts:23–26`, `supabase/migrations/0033_tenant_calendar.sql:39–51`.

The customer filter checks device-local end of day. A completed 09:00 appointment and a confirmed 09:00 appointment both counted at 15:00. Sorting text also need not follow chronological order. Carry the canonical start instant into the customer model, use an explicit status list and Manila-local fallback for legacy rows. Refresh on focus and at the next boundary. Keep pending requests discoverable in their own filter. Test midnight, different device time zones and missing start times.

**M4 · P2 · Observed · Profile and location edits can diverge**

`src/features/tenancy/api/actions.ts:88–121`, `src/features/tenant-dashboard/components/profile-view.tsx:152–169`.

The business update commits before the location upsert. The UI receives a failure and retains the old local state despite a changed business. The initial lookup also ignores errors before choosing the insert path. Handle lookup errors first. Prefer a single owner-scoped transactional update for the existing business and location. If keeping partial saves, explicitly reload the persisted values and offer a location-only retry. Test a location failure and interrupted retry.

**M5 · P2 · Conditional · Listing and appointment queries assume one complete page**

`src/features/tenancy/api/queries.ts:60–71,137–144,186–200,203–229`, `src/components/landing/landing-page.tsx:28–38`, `src/app/bookings/page.tsx:12–17`, `src/app/notifications/page.tsx:40–48`, `src/app/tenant-dashboard/appointments/page.tsx:24–28`.

The directory fetches all businesses and sends all IDs to a second media query. Each business scans the media array again. Unbounded selects can silently omit rows beyond a configured limit. Oldest-first appointment queries can displace recent bookings. [Supabase documents a default cap of 1,000 rows](https://supabase.com/docs/reference/javascript/v1/select). The deployed cap was not checked. Add stable ordering with an ID tie-breaker, paginate, select only needed columns, group photos once and bound ID batches. Keep search, map and wishlist results complete across pages. Recheck anonymous RLS on every request. Test above a small configured cap before measuring real payloads.

**M6 · P2 · Observed · Admin document retrieval scales with the whole queue**

`src/features/admin/api/queries.ts:10–38,54`, `src/lib/r2/client.ts:61–79`, `src/app/admin/provider-applications/page.tsx:54–60`.

The queue loads all applications, ignores secondary query errors and serially checks storage and signs each document. A failed lookup can appear as “None linked”. The five-minute links can expire during review. Page the queue, distinguish unavailable files from no files and issue fresh links on authorized demand after checking application, record, category and key. Keep private storage and the existing 404-only legacy fallback. Test delayed opening and storage outages.

**M7 · P2 · Conditional · Shared staff roles have different contracts**

`supabase/migrations/0040_security_boundaries.sql:4–10`, `supabase/operations/0046_shared_security_compatibility.sql:27–39`, `src/proxy.ts:68–74`, `src/server/auth/guard.ts:19–29`, `src/app/api/billing/proofs/route.ts:153–162`, `src/features/billing/api/actions.ts:30,54,78`.

The optional shared operation recognizes verified super admins. Marketplace admin guards and the receipt route use exact role lists. This may be intentional given the separate admin application. Document the intended matrix and test it with and without 0046 prerequisites. Preserve current denials until the shared application owner confirms the contract. Never infer provider access from a staff role. No live database state inferred from migration files.

**M8 · P2 · Observed · Notification read actions do not survive reload**

`src/features/notifications/components/notification-center.tsx:57–69,80`, `src/app/notifications/page.tsx:26–33`, `src/app/tenant-dashboard/notifications/page.tsx:36–56`.

Read IDs live in a mounted component and the regenerated events lack persisted read state. Dismissed items return as unread. Prefer durable acknowledgements scoped to the authenticated recipient and event version. Reuse any shared notification store after verifying ownership. Otherwise label the action as session-only until persistence is agreed. Test refresh, account switching and a new status for a previously read appointment.

**M9 · P2 · Observed · Sheets lack consistent modal keyboard behavior**

`src/components/ui/sheet.tsx:7–29,45–59`, `src/components/ui/dialog.tsx:17–57`, `src/features/appointments/components/customer-bookings-page.tsx:223–224`, `src/features/tenant-dashboard/components/service-form-sheet.tsx:206`, `src/components/landing/site-header.tsx:261`.

Sheet declares a modal but does not contain or restore focus or handle Escape. Six of seven Sheet call sites omit its optional label and the title is not associated automatically. Dialog handles Escape separately. Reuse the installed Base UI dialog primitive behind the shared wrappers. Preserve styling, scroll behavior, nested panels and busy-state dismissal rules. Test keyboard-only use, screen-reader naming and mobile scrolling against the [WAI modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/).

**M10 · P2 · Local · Geocoding rejects repeated cached lookups**

`src/server/rate-limit.ts:7–8`, `src/app/api/geocode/address/route.ts:11–28`, `src/app/api/geocode/city/route.ts:21–31`, `src/components/landing/discovery-search.tsx:84–113,137–140`.

The global permit is consumed before the cached fetch. A simulated hot-cache return followed by a second request produced 200 then 429 before the second fetch. A slow response can also replace newer search results. Keep client quotas, coalesce identical misses, check reusable results before charging an upstream permit and cancel or discard outdated lookups. Keep the [Nominatim upstream limit](https://operations.osmfoundation.org/policies/nominatim/) across instances. Avoid logging address text.

**M11 · P2 · Observed · CI can pass without browser coverage**

`package.json:10`, `Jenkinsfile:35–41`, `tests/chats.browser.test.cjs:8–17`, `tests/skeletons.browser.test.cjs:9–19`, `tests/business-photos.test.cjs:456`, `tests/turnstile.browser.test.cjs:6–8`, `tests/dashboard-overview.browser.cjs:11–18`.

The default glob excludes the dashboard browser suite. Other suites skip or exit when external browser tools are absent. The baseline demonstrated both behaviors. Add an explicit browser job with pinned tooling and a documented browser executable. Report missing prerequisites as failures in that job. Keep the local fast suite usable. Include phone, tablet, desktop and keyboard cases.

## Low

**L1 · P3 · Observed · Empty routes and stale scaffolding**

`src/app/(public)/search/page.tsx:1–2`, `src/app/dashoard/[businessId]/page.tsx:1–2`, `src/app/onboardings/page.tsx:1–2`, `src/app/admin/cron/billing-reconcile/page.tsx:1–2`, `src/features/appointments/index.ts:9`, `src/features/appointments/mock-data.ts:3,107`.

21 page modules return null across public (11), misspelled dashoard (7), onboarding (2) and admin (1) routes. A blank page can appear valid. A production barrel re-exports unused appointment fixtures. The source tree also has 58 zero-byte files. Confirm external links and framework conventions before removing anything. Redirect supported aliases, explicitly return not-found where appropriate, keep fixtures in tests and verify both existing and retired URLs. Do not mass-delete files from a static graph.

**L2 · P3 · Observed · Cache invalidation targets a tag with no current reader**

`src/features/tenancy/api/catalog-invalidation.ts:4–6`, `src/features/tenancy/api/public-catalog.ts:5–11`, `src/features/tenancy/api/actions.ts:137–145`, `tests/service-publication.test.cjs:78`.

Mutations expire a tag but the catalog uses request-scoped React cache. The test checks the tag event instead of customer-visible freshness. After checking router cache behavior, remove redundant invalidation and replace that assertion with publication, hold and restoration checks across requests. Preserve necessary path invalidation. Do not cache a billing eligibility decision across users or requests.

**L3 · P3 · Observed · Service image delivery needs separate preview and listing treatment**

`src/features/tenant-dashboard/components/service-photo-carousel.tsx:37`, `src/features/tenant-dashboard/components/service-photo-picker.tsx:87`, `src/features/tenant-dashboard/components/services-view.tsx:468`, `src/app/api/business-photos/[id]/route.ts:58–60`.

ESLint flags three native images. Local preview URLs and temporary signed resources have different lifetimes. Offscreen service rows can eagerly request original images. Measure transferred bytes and loading time, lazy-load offscreen thumbnails and retain local previews. Preserve the existing private cache policy and signed URL lifetimes. Avoid adding an optimizer solely to silence lint.

**L4 · P3 · Observed · Large registration component subscribes to every step**

`src/components/listing/listing-page.tsx:84–115,243–289,701,838,1058,1231,1307`, `src/features/business-profile/store/onboarding.store.ts:141–158`.

The wizard owns many store subscriptions, network calls, file handling and form rendering. Changing a subscribed field reruns the parent. This complicates failure recovery and review. Extract the submission coordinator as part of H1 and move field subscriptions into the relevant steps only where profiling supports it. Keep one Zustand draft and its existing persistence allowlist. Measure rerenders before additional splits.

## Coverage and controls to retain

Reviewed the tracked tree and traced selected workflows in depth. This is a repository review and local regression baseline. It does not certify a deployed environment or claim line-by-line verification of every file.

- **Inventory.** 482 tracked files at the base revision, 366 under src, 66 page modules, 27 nested loading files, 14 route handlers, six server action modules, 39 migrations, a separate 0046 compatibility operation and 26 test/support files. Reviewed configuration, the lockfile, Docker, Compose, Jenkins, GitHub Actions and existing project guidance. The separate Admin project was outside this checkout.
- **Frontend.** Public profile and directory use an anonymous client and request-scoped memoization. Preserve this separation from privileged sessions. Dashboard overview uses bounded rows and parallel queries. Chat has visibility-aware refresh, abort handling and retries. The registration store excludes identity files and billing details from session storage. MapLibre imports dynamically. A static import walk reached 297 of 364 TS/TSX modules from app files and proxy. The other 67 are candidates only. Runtime imports, CSS, tool uses and test-only imports need independent verification. No measured bundle or rendering-time claims.
- **Authentication and database.** Supabase user verification, role reads, server guards, Zod schemas, owner checks, database policies and scoped RPCs form separate layers. Preserve RLS and independent action checks. Migration 0039 applies billing visibility and booking rules. 0040 limits writes. 0046 under operations depends on the shared admin schema. 0048 adds an atomic shared counter with restricted execute grants and six write triggers. No SQL was applied to hosted Supabase. Review deployed grants, policies and the actual migration ledger separately. See [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security) and [Next.js data security](https://nextjs.org/docs/app/guides/data-security).
- **Sensitive data and browser boundaries.** No tracked environment files or hits in a limited current-tree check for common private-key, AWS, Supabase secret and GitHub token formats. This excludes history, hosted settings and built artifacts. Client configuration uses public keys. Server credentials should remain server-only. Reviewed origin checks, callback destinations, input schemas, database client filters, error mapping and console metadata. Map popup strings use escaping in `src/components/landing/business-map.tsx:73,152–188`. Keep untrusted text out of raw markup. No live probing, password attempts, external uploads, or actual customer records used.
- **Operations.** Preserve private receipt and identity storage, validation before promotion, explicit upload quotas, verification and billing holds. Verify private bucket access, lifecycle cleanup, deployment-specific origin policy, trusted proxy headers, CAPTCHA and shared counters in staging. These settings cannot be established from source alone. Unknown proxy addresses share a conservative bucket in `src/server/rate-limit.ts:27–34`. Monitor legitimate 429 and 503 rates before changing limits.

### Handler inventory

Paths below use public URLs. The methods are explicitly exported handlers. Framework-generated methods were not exercised over HTTP.

| Methods and routes | Reviewed boundary |
| --- | --- |
| GET /callback · POST /api/auth/email | PKCE callback and safe destination, operation allowlist, origin, bounded JSON, quota and CAPTCHA handoff |
| GET /api/geocode/address, /api/geocode/city, /api/locations | Public query limits, upstream destinations, timeouts, caching and quotas |
| GET /api/chats, /api/tenant-calendar | Session and role checks, scoped reads, range or cursor validation, backend limits |
| GET /api/billing/invoices/[id] · GET and POST /api/billing/proofs | Tenant scope, invoice details, receipt validation, private retrieval, payment recording and verification |
| GET and POST /api/business-photos · GET /api/business-photos/[id] | Owner mutations, access-aware signed reads, cache lifetime and cleanup |
| POST /api/photo-uploads, /api/service-photos | Direct staging and legacy uploads, file limits, validation, authorization, metadata and retries |
| GET and POST /admin/api/webhooks/stripe | Explicit 501 stub behind admin routing. Do not assume webhook reconciliation is operational. Current billing uses manual verification. |

### Baseline before approval

| Check | Result |
| --- | --- |
| Git | Clean before review. HEAD matched origin/main at branch creation. |
| Node 24.14.0 · TypeScript | `tsc --noEmit --incremental false --noUnusedLocals --noUnusedParameters` passed. These flags do not detect all unused exports. |
| ESLint | `npm run lint` exited 0. Three warnings listed in L3. |
| Unit and local SQL integration | `npm test` exited 0. 119 reported tests, 117 passed, 0 failed, 2 skipped. Includes PGlite fixtures and billing hold checks. See M11 for additional browser omissions. |
| Dependency advisory check | `pnpm audit --audit-level low` exited 1 with C1. Registry access succeeded after the network-restricted attempt. No package installs or changes. |
| Read-only local checks | Evaluated current duration and upcoming functions, simulated failed service and amenity writes, a profile read outage and repeated cached city lookup. These were in-memory checks, not committed regression tests or live service calls. |
| Deferred | Production build, browser and live staging validation remain for approved changes. No hosted services were modified. |

## Proposed implementation order and approval

1. **First isolated change, C1 and H4.** Align package manager pins and the image build configuration. Repeat the advisory check, frozen install, lint, type-check, tests and production build. Confirm the public widget is in the published client without exposing secrets. Keep both changes independently revertible.
2. **Protect existing records, H1–H3 and M4.** Write failure and retry tests first. Confirm the shared migration sequence with the admin project before authoring additive SQL. Test rollback, ownership, incomplete uploads, duplicate submits, concurrent edits, storage retries and interrupted commits with isolated fixtures. Avoid deleting historical records. Keep migrations backward compatible.
3. **Correct business information, H5–H6 and M1–M3.** Add duration and time-zone regression tests. Distinguish a failed read from a measured zero. Check customer, provider, restricted and signed-out states. Preserve approval rules, booking status transitions and existing appointments.
4. **Improve coverage and scale, M5–M11.** Establish the browser job before changing shared UI. Test notifications, large lists, anonymous catalog freshness, the staff role matrix, modal focus, cold and warm search results. Measure request counts and payloads before and after. Keep role changes and any new persistence separately reviewable.
5. **Cleanup, L1–L4.** Confirm route ownership and consumers. Replace implementation-detail tests with behavior checks. Profile before and after. Run the full lint, type, unit, integration, regression, browser and production build gates again. Report changed files, results, unresolved risks and rollback notes before review.

### Decisions for the owner

- **Q1.** Approve only the first isolated change, or the full plan in phases? I recommend starting with the toolchain and Docker build. The owner subsequently authorized all five phases.
- **Q2.** Should the marketplace also operate as a Super Admin console? I recommend keeping privileged staff management in the separate admin project and documenting which shared reads are required. Preserve current role boundaries until confirmed.
- **Q3.** What should tenants see when a metric has no reliable source? I recommend displaying verified counts only and hiding unmeasured revenue and conversion. This avoids confusing missing data with zero activity.
