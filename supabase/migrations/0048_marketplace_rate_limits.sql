-- Additive. Shared admin migrations reserve 0041-0047. Existing RLS, staff
-- checks, billing, photo and chat quotas are intentionally left alone.
begin;

create table if not exists public.marketplace_rate_windows (
  bucket text primary key check (length(bucket) between 1 and 128),
  hits integer not null check (hits > 0),
  expires_at timestamptz not null
);
alter table public.marketplace_rate_windows enable row level security;
revoke all on public.marketplace_rate_windows from public, anon, authenticated, service_role;
create index if not exists marketplace_rate_expiry on public.marketplace_rate_windows(expires_at);

-- Only trusted code supplies a policy. A zero result admits one operation.
-- Rejected requests neither extend the window nor inflate the counter.
create or replace function public.consume_marketplace_limit(
  p_bucket text, p_limit integer, p_seconds integer
) returns integer language plpgsql security definer set search_path = '' as $$
declare
  cutoff timestamptz;
  instant timestamptz := clock_timestamp();
begin
  if p_bucket is null or p_limit is null or p_seconds is null
    or p_limit not between 1 and 10000 or p_seconds not between 1 and 86400 then
    raise exception 'Invalid rate limit' using errcode='22023';
  end if;
  -- Bounded cleanup without requiring cron or blocking another worker.
  if random() < 0.02 then
    delete from public.marketplace_rate_windows where bucket in (
      select bucket from public.marketplace_rate_windows
      where expires_at <= instant order by expires_at limit 100 for update skip locked
    );
  end if;
  insert into public.marketplace_rate_windows as w(bucket, hits, expires_at)
    values (p_bucket, 1, instant + make_interval(secs => p_seconds))
  on conflict (bucket) do update set
    hits = case when w.expires_at <= instant then 1 else w.hits + 1 end,
    expires_at = case when w.expires_at <= instant then excluded.expires_at else w.expires_at end
  where w.expires_at <= instant or w.hits < p_limit
  returning expires_at into cutoff;
  if found then return 0; end if;
  select expires_at into cutoff from public.marketplace_rate_windows where bucket = p_bucket;
  return greatest(1, ceil(extract(epoch from cutoff - clock_timestamp()))::integer);
end $$;
revoke all on function public.consume_marketplace_limit(text,integer,integer) from public, anon, authenticated;
grant execute on function public.consume_marketplace_limit(text,integer,integer) to service_role;

-- These operations can originate directly from the Supabase browser SDK.
-- Charge the signed-in actor, never a customer ID supplied in a payload.
create or replace function public.limit_marketplace_write()
returns trigger language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if actor is null then return new; end if;
  if tg_table_name = 'appointments' then
    if new.customer_id is distinct from actor then return new; end if;
  end if;
  if public.consume_marketplace_limit('db:' || tg_argv[0] || ':' || actor::text,
      tg_argv[1]::integer, tg_argv[2]::integer) > 0 then
    raise exception 'Too many requests. Please wait and try again.' using errcode = 'PT429';
  end if;
  return new;
end $$;
revoke all on function public.limit_marketplace_write() from public, anon, authenticated;

create or replace trigger marketplace_bookings_limit after insert on public.appointments
  for each row execute function public.limit_marketplace_write('booking', '5', '600');
create or replace trigger marketplace_cancellations_limit after update of status on public.appointments
  for each row when (new.status = 'Cancelled' and old.status is distinct from new.status)
  execute function public.limit_marketplace_write('cancel', '10', '600');
create or replace trigger marketplace_applications_limit after insert on public.provider_applications
  for each row execute function public.limit_marketplace_write('application', '3', '3600');
create or replace trigger marketplace_profile_limit after update of name, description, provider_type, years_experience, facebook_page
  on public.businesses for each row when (current_user = 'authenticated')
  execute function public.limit_marketplace_write('profile', '20', '600');
create or replace trigger marketplace_services_limit after insert or update on public.business_services
  for each row when (current_user = 'authenticated')
  execute function public.limit_marketplace_write('service', '30', '600');
create or replace trigger marketplace_calendar_limit after insert or update on public.business_calendar_events
  for each row execute function public.limit_marketplace_write('calendar', '60', '600');
commit;
