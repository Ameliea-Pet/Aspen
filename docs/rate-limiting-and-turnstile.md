# Ameliea rate limiting and Turnstile rollout

## Before deploying the marketplace

1. Test supabase/migrations/0048_marketplace_rate_limits.sql on staging, then apply the complete file once in the shared Supabase SQL Editor. Keep the existing staff and upload compatibility changes. Do not rerun 0040, 0046 or 0047. The script adds an isolated counter table, a service-only RPC and write triggers. It leaves old quotas and RLS intact. Verify all three checks return true.

```sql
select
  has_function_privilege('service_role','public.consume_marketplace_limit(text,integer,integer)','execute') as service_ok,
  not has_function_privilege('anon','public.consume_marketplace_limit(text,integer,integer)','execute')
    and not has_function_privilege('authenticated','public.consume_marketplace_limit(text,integer,integer)','execute') as clients_denied,
  (select count(*) = 6 from pg_trigger where tgfoid = 'public.limit_marketplace_write()'::regprocedure
     and tgenabled = 'O' and not tgisinternal) as triggers_enabled;
```

2. In Vercel Project Settings → Environment Variables, retain NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY. Configure SUPABASE_SERVICE_ROLE_KEY and a separate RATE_LIMIT_HMAC_KEY server-side only. Generate 32 random bytes locally with `node -p "require('node:crypto').randomBytes(32).toString('hex')"`. Use the same HMAC key on every instance within an environment. Store it privately. Never paste it into chat or Git. Production returns 503 on counter failures or missing configuration. Local next dev without an HMAC key uses temporary per-process counters only.
3. Verify Vercel system variables are enabled and that two different networks receive different client buckets on staging. The application reads x-vercel-forwarded-for on Vercel. Self-hosted deployments must sit behind a trusted reverse proxy that overwrites X-Real-IP and prevents direct origin access before setting RATE_LIMIT_TRUST_PROXY=true. Otherwise unknown addresses share a single conservative bucket.
4. In Cloudflare Turnstile → Add widget, choose Managed and allow the marketplace and admin hostnames. Put NEXT_PUBLIC_TURNSTILE_SITE_KEY in both builds. Keep the secret in Supabase Auth. For Docker supply the site key at build and server secrets at runtime. Use separate staging settings. Redeploy both applications before switching on CAPTCHA. See [the Admin project prompt](./admin-dashboard-rate-limiting-prompt.md).
5. In Supabase → Authentication → Bot and Abuse Protection, select Turnstile, enter the matching secret and enable CAPTCHA. Verify missing and expired tokens are rejected, then test login, signup, resend, recovery, OAuth, invitations and session refresh in both apps. A widget alone does not validate tokens. Do not redeem the same token twice. If an older build needs to be restored, coordinate the CAPTCHA setting first to avoid locking users out.

## Cloudflare Free rule

Use a proxied custom hostname with a valid Vercel certificate and Full (strict) TLS. Verify authentication redirects and bypass caching for private content. In Security → Security rules → Create rule → Rate limiting rules, use this path filter.

```text
(http.request.uri.path eq "/api/auth/email" or starts_with(http.request.uri.path, "/api/geocode/") or http.request.uri.path eq "/api/locations")
```

Start at 20 requests per IP per 10 seconds. Block for 10 seconds. These paths share one counter per IP. Check Security → Analytics → Events for sampled rate limiting events, Vercel logs for 429 and 503, and Supabase Auth logs for direct requests. If normal customers sharing a network are affected, raise the threshold or narrow the filter. Never log request bodies, authentication tokens, signed URLs or secrets.

Cloudflare rules on the site do not cover direct Supabase, R2 or Vercel URLs. Review deployment protection and keep Supabase Auth limits enabled. The marketplace email proxy uses a public Supabase key. Supabase may aggregate its traffic by server egress address. Monitor shared upstream quotas before launch. Do not lower token limits indiscriminately or pass untrusted IP headers. See [Supabase limits](https://supabase.com/docs/guides/auth/rate-limits) and [Vercel proxy guidance](https://vercel.com/docs/security/reverse-proxy).

## Policy reference

- Login uses 10 submissions per normalized email and IP pair plus 40 per IP per 15 minutes. Counting all submissions avoids racing separate success and failure updates. A single remote IP cannot lock an account globally by guessing an email.
- Signup allows 5 per IP per 15 minutes. Resends allow 3 per email per 15 minutes and password recovery allows 3 per email per 30 minutes. Both share a cap of 20 per IP per 15 minutes.
- Location lookups allow 30 per IP per minute. Geocoding allows 10 per IP per minute plus one shared admission per second across both Nominatim routes, including cache hits. Use a dedicated upstream service if traffic grows.
- Authenticated chat, calendar and gallery reads share 120 per minute per user. Photo operations allow 120 per user per minute in addition to existing file quotas. Receipt submission allows 5 per business per hour. Invoice downloads allow 30 per business per 10 minutes and private downloads allow 30 per account per minute.
- Database triggers count committed rows per actor including direct SDK writes. Booking requests allow 5 per 10 minutes and cancellations 10 per 10 minutes. Applications allow 3 per hour. Profile edits allow 20, service creates and edits 30, and calendar changes 60 per 10 minutes. Separate action limits cover business hours, amenities and service media. Rejected database transactions roll back their own counter changes.
- Keep these fixed windows under review. A cluster of requests can span a window boundary. Expired rows are cleaned up in bounded batches under traffic. To roll back application changes, redeploy the previous compatible build first. Leave shared database functions in place until dependencies are reviewed.
