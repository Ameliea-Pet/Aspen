-- Manual migration for the shared marketplace and Admin Dashboard database.
-- Run this entire file last, after marketplace 0040 and admin migrations through
-- 0045. Reapplying older function definitions can undo the compatibility fix.
-- Safe to rerun. No accounts, existing quota counters or staff grants are reset.

begin;

do $preflight$
begin
  if to_regprocedure('public.is_admin()') is null
     or to_regprocedure('public.is_verified_admin()') is null
     or to_regprocedure('public.is_super_admin()') is null then
    raise exception 'Missing administrator helpers. Check admin migrations 0024 through 0026.';
  end if;
  if to_regprocedure('public.customer_access_allowed()') is null
     or to_regclass('public.customer_account_controls') is null then
    raise exception 'Missing customer access controls. Check admin migration 0042.';
  end if;
  if to_regclass('public.photo_upload_quotas') is null
     or to_regprocedure('public.consume_photo_upload_quota(text)') is null then
    raise exception 'Missing photo upload quotas. Check marketplace migration 0030.';
  end if;
end
$preflight$;

-- Preserve the function identity and grants used by existing views and policies.
-- Super Admin-only actions still use their separate is_super_admin() check.
create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = ''
as $admin$
  select exists (
    select 1
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.id = (select auth.uid())
      and p.role in ('admin', 'super_admin')
      and u.email_confirmed_at is not null
  );
$admin$;

create or replace function public.consume_photo_upload_quota(p_phase text)
returns void
language plpgsql security definer set search_path = ''
as $quota$
declare
  actor uuid := auth.uid();
begin
  if p_phase is null or p_phase not in (
    'reserve', 'validate', 'document_reserve', 'document_validate'
  ) then
    raise exception 'Invalid quota phase' using errcode = '22023';
  end if;

  -- Applicants need document uploads before receiving a provider role.
  -- Check restrictions explicitly because this function runs with owner rights.
  if actor is null or public.customer_access_allowed() is not true
     or not exists (
       select 1
       from public.profiles p
       join auth.users u on u.id = p.id
       where p.id = actor and u.email_confirmed_at is not null
         and (p.role = 'provider' or p_phase in ('document_reserve', 'document_validate'))
     ) then
    raise exception 'Verified upload account required' using errcode = '42501';
  end if;

  -- Serialize concurrent submissions for this account. Both upload types share
  -- the original one-hour window, 30 reservations and 120 validation attempts.
  insert into public.photo_upload_quotas (owner_id, window_start)
    values (actor, now()) on conflict (owner_id) do nothing;
  perform 1 from public.photo_upload_quotas where owner_id = actor for update;

  update public.photo_upload_quotas
    set window_start = now(), reservations = 0, validations = 0
    where owner_id = actor and window_start <= now() - interval '1 hour';

  if p_phase in ('reserve', 'document_reserve') then
    update public.photo_upload_quotas set reservations = reservations + 1
      where owner_id = actor and reservations < 30;
  else
    update public.photo_upload_quotas set validations = validations + 1
      where owner_id = actor and validations < 120;
  end if;
  if not found then
    raise exception 'Upload rate limit reached; retry later';
  end if;
end
$quota$;

revoke all on function public.consume_photo_upload_quota(text) from public, anon;
grant execute on function public.consume_photo_upload_quota(text) to authenticated;

commit;

-- Read-only installation check. All four columns should be true.
select
  a.prosrc like '%''super_admin''%' and a.prosrc like '%email_confirmed_at%'
    as verified_staff_roles,
  q.prosrc like '%document_reserve%' and q.prosrc like '%document_validate%'
    as document_phases,
  q.prosrc like '%customer_access_allowed%' as customer_restrictions,
  has_function_privilege('authenticated', q.oid, 'EXECUTE')
    and not has_function_privilege('anon', q.oid, 'EXECUTE') as quota_permissions
from pg_catalog.pg_proc a
cross join pg_catalog.pg_proc q
where a.oid = 'public.is_admin()'::regprocedure
  and q.oid = 'public.consume_photo_upload_quota(text)'::regprocedure;
