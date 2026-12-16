-- Requires 0038. Holds remain derived from billing_access and Manila billing dates.
-- Never overwrite publication state: verified settlement restores eligible listings.
begin;

-- Keep owner/admin access for billing and private management. All customer reads,
-- including direct PostgREST queries, must pass the current billing policy.
drop policy if exists billing_listing_access on public.businesses;
create policy billing_listing_access on public.businesses as restrictive for select
using (owner_id = (select auth.uid()) or public.is_admin() or public.billing_access(id));
drop policy if exists billing_service_access on public.business_services;
create policy billing_service_access on public.business_services as restrictive for select
using (public.is_business_owner(business_id) or public.is_admin() or public.billing_access(business_id));

create or replace function public.billing_guard_booking() returns trigger
language plpgsql security definer set search_path = '' as $$
declare b public.businesses; requested text[];
begin
  -- Existing appointments can still be cancelled by authorized actors. Keep their
  -- history and let the original appointment RLS determine who can change them.
  if tg_op = 'UPDATE' then
    if new.business_id is not distinct from old.business_id
      and new.business_uuid is not distinct from old.business_uuid
      and new.service_id is not distinct from old.service_id
      and new.appointment_date is not distinct from old.appointment_date
      and new.appointment_time is not distinct from old.appointment_time
      and new.status = 'Cancelled' then return new; end if;
    if public.is_admin() then return new; end if;
  end if;

  select * into b from public.businesses where slug = new.business_id;
  if b.id is null or (new.business_uuid is not null and new.business_uuid <> b.id) then
    raise exception 'This business is not available for booking' using errcode = '23514';
  end if;
  if not public.billing_access(b.id) then
    raise exception 'This business is on hold and cannot accept appointments' using errcode = '23514';
  end if;

  -- Validate new requests or changed targets/schedules, including submissions from
  -- stale browser tabs. A forged slug cannot bypass a held service's business.
  if tg_op = 'INSERT' or new.business_id is distinct from old.business_id
    or new.service_id is distinct from old.service_id
    or new.appointment_date is distinct from old.appointment_date
    or new.appointment_time is distinct from old.appointment_time then
    if b.status <> 'published' or not public.has_approved_business_application(b.id) then
      raise exception 'This business is not available for booking' using errcode = '23514';
    end if;
    select array_agg(distinct btrim(item)) into requested
      from unnest(string_to_array(new.service_id, ',')) item;
    if coalesce(cardinality(requested), 0) = 0 or exists (
      select 1 from unnest(requested) requested_id where not exists (
        select 1 from public.business_services s
        where s.id::text = requested_id and s.business_id = b.id and s.status = 'active'
      )
    ) then
      raise exception 'Choose a published service from this business' using errcode = '23514';
    end if;
  end if;
  new.business_uuid := b.id;
  return new;
end $$;
revoke all on function public.billing_guard_booking() from public, anon, authenticated;
drop trigger if exists appointments_billing_access on public.appointments;
create trigger appointments_billing_access
before insert or update of status, business_id, business_uuid, service_id, appointment_date, appointment_time
on public.appointments for each row execute function public.billing_guard_booking();

commit;
