begin;

-- Use the same verified identity requirement for direct database calls and the UI.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p join auth.users u on u.id = p.id
    where p.id = (select auth.uid()) and p.role = 'admin' and u.email_confirmed_at is not null
  )
$$;

-- New application columns must not silently become writable by an applicant.
create or replace function public.guard_pending_application_fields() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not public.is_admin() and
    (to_jsonb(new) - array['identity_documents','identity_details','updated_at'])
    is distinct from (to_jsonb(old) - array['identity_documents','identity_details','updated_at']) then
    raise exception 'Application review fields require an administrator' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists provider_applications_guard_fields on public.provider_applications;
create trigger provider_applications_guard_fields before update on public.provider_applications
for each row when (current_user = 'authenticated') execute function public.guard_pending_application_fields();

-- Keep workflow decisions, audit fields and derived calendar fields server-owned.
-- Trigger-computed columns and the SECURITY DEFINER cancellation RPC still work.
revoke insert, update on public.appointments from public, anon, authenticated;
grant insert (customer_id, business_id, business_name, service_id, service_name,
  customer_name, customer_email, customer_phone, pet_name, pet_type,
  appointment_date, appointment_time, notes) on public.appointments to authenticated;
grant update (status, rejection_reason, appointment_date, appointment_time)
  on public.appointments to authenticated;

-- A service or application association requires permission on that specific target,
-- even when the caller also supplies a business association.
drop policy if exists media_target_ownership on public.media_assets;
create policy media_target_ownership on public.media_assets as restrictive
for insert to authenticated with check (
  public.is_admin() or (
    (business_id is null or public.is_business_owner(business_id))
    and (service_id is null or exists (select 1 from public.business_services s
      where s.id = media_assets.service_id and public.is_business_owner(s.business_id)))
    and (provider_application_id is null or exists (select 1 from public.provider_applications a
      where a.id = media_assets.provider_application_id and a.applicant_id = (select auth.uid())))
  )
);

-- Active document metadata attests to the server having verified the stored bytes.
drop policy if exists document_insert_pending on public.media_assets;
create policy document_insert_pending on public.media_assets as restrictive
for insert to authenticated with check (category <> 'identity_document' or status = 'pending');
drop policy if exists document_activation_server_only on public.media_assets;
create policy document_activation_server_only on public.media_assets as restrictive
for update to authenticated with check (category <> 'identity_document' or status in ('pending','deleted','failed'));

-- Applicants upload identity documents before becoming providers. Give them access
-- to their own quota while retaining provider-only business photo reservations.
create or replace function public.consume_photo_upload_quota(p_phase text)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); consumed integer;
begin
  if p_phase is null or p_phase not in ('reserve','validate','document_reserve','document_validate') then
    raise exception 'Invalid quota phase';
  end if;
  if actor is null or not exists (select 1 from auth.users u join public.profiles p on p.id = u.id
    where u.id = actor and u.email_confirmed_at is not null
    and (p_phase in ('document_reserve','document_validate') or p.role = 'provider')) then
    raise exception 'Verified upload account required' using errcode = '42501';
  end if;
  insert into public.photo_upload_quotas(owner_id,window_start) values(actor,now()) on conflict do nothing;
  perform 1 from public.photo_upload_quotas where owner_id = actor for update;
  update public.photo_upload_quotas set window_start = now(), reservations = 0, validations = 0
    where owner_id = actor and window_start <= now() - interval '1 hour';
  if p_phase in ('reserve','document_reserve') then
    update public.photo_upload_quotas set reservations = reservations + 1
      where owner_id = actor and reservations < 30 returning reservations into consumed;
  else
    update public.photo_upload_quotas set validations = validations + 1
      where owner_id = actor and validations < 120 returning validations into consumed;
  end if;
  if consumed is null then raise exception 'Upload rate limit reached; retry later'; end if;
end $$;
revoke all on function public.consume_photo_upload_quota(text) from public, anon;
grant execute on function public.consume_photo_upload_quota(text) to authenticated;

commit;
