-- Apply after 0048. No changes to staff role definitions or existing listings.
begin;

-- A single RPC call commits both parts or rolls both back. Keep caller RLS.
create or replace function public.save_provider_profile(p_profile jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  bid uuid;
  loc jsonb := p_profile->'locationDetails';
begin
  update public.businesses set name=p_profile->>'businessName',
    provider_type=p_profile->>'providerType', description=p_profile->>'businessDescription',
    years_experience=(p_profile->>'yearsExperience')::integer,
    facebook_page=nullif(p_profile->>'facebookPage','')
  where owner_id=auth.uid() and public.is_business_owner(id)
  returning id into strict bid;

  insert into public.business_locations
    (business_id,province,city_municipality,barangay,street_address,landmark,additional_details,longitude,latitude)
  values (bid,loc->>'province',loc->>'cityMunicipality',loc->>'barangay',loc->>'streetAddress',
    loc->>'landmark',loc->>'additionalDetails',(loc->'coordinates'->>0)::float8,(loc->'coordinates'->>1)::float8)
  on conflict (business_id) do update set province=excluded.province,
    city_municipality=excluded.city_municipality, barangay=excluded.barangay,
    street_address=excluded.street_address, landmark=excluded.landmark,
    additional_details=excluded.additional_details, longitude=excluded.longitude, latitude=excluded.latitude;
  return bid;
end $$;

create or replace function public.replace_provider_amenities(p_business uuid,p_items jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)>40 then
    raise exception 'Invalid amenities';
  end if;
  perform 1 from public.businesses where id=p_business and owner_id=auth.uid()
    and public.is_business_owner(id) for update;
  if not found then raise exception 'Business unavailable'; end if;
  delete from public.business_amenities where business_id=p_business;
  insert into public.business_amenities(business_id,amenity_id,label,is_custom)
    select p_business, x.id, x.label, coalesce(x.custom,false)
    from jsonb_to_recordset(p_items) as x(id text,label text,custom boolean);
end $$;

-- Queue only record-bound service keys. This also runs on FK cascade.
create table if not exists public.service_photo_cleanup (
  object_key text primary key,
  owner_id uuid not null,
  queued_at timestamptz not null default now()
);
alter table public.service_photo_cleanup enable row level security;
revoke all on public.service_photo_cleanup from public, anon, authenticated;
grant select,delete on public.service_photo_cleanup to service_role;
create index if not exists cleanup_by_owner on public.service_photo_cleanup(owner_id,queued_at);

create or replace function public.queue_service_photo_cleanup()
returns trigger language plpgsql security definer set search_path='' as $$
declare prefix text := 'services/'||old.service_id::text||'/service_photo/'||old.id::text||'-';
begin
  if old.category='service_photo' and starts_with(old.object_key,prefix)
    and substring(old.object_key from length(prefix)+1) ~ '^[a-zA-Z0-9_.-]+$' then
    insert into public.service_photo_cleanup(object_key,owner_id)
      values(old.object_key,old.owner_id) on conflict do nothing;
  end if;
  return old;
end $$;
revoke all on function public.queue_service_photo_cleanup() from public,anon,authenticated;
create or replace trigger queue_service_cleanup after delete on public.media_assets
  for each row execute function public.queue_service_photo_cleanup();

create or replace function public.remove_provider_service_media(p_service uuid,p_business uuid,p_assets uuid[])
returns void language plpgsql security invoker set search_path='' as $$
declare removed integer;
begin
  perform 1 from public.business_services where id=p_service and business_id=p_business
    and public.can_manage_business_services(p_business) for update;
  if not found then raise exception 'Service unavailable'; end if;
  if p_assets is null then
    delete from public.business_services where id=p_service and business_id=p_business;
    if not found then raise exception 'Service could not be deleted'; end if;
  else
    delete from public.media_assets where service_id=p_service and category='service_photo'
      and owner_id=auth.uid() and id=any(p_assets);
    get diagnostics removed = row_count;
    if removed <> cardinality(p_assets) then raise exception 'Photos changed. Refresh and retry'; end if;
  end if;
end $$;

-- Only documents selected at submission need completion. Empty selections stay optional.
-- Keep the original manifest separate from the legacy identity_documents link field.
alter table public.provider_applications add column if not exists upload_manifest jsonb;
update public.provider_applications set upload_manifest=identity_documents
  where status='pending' and upload_manifest is null and jsonb_typeof(identity_documents)='array'
    and identity_documents->0 ? 'path';

create or replace function public.check_application_uploads()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' then
    new.upload_manifest := case when new.identity_documents->0 ? 'path' then new.identity_documents else '[]'::jsonb end;
  else
    new.upload_manifest := old.upload_manifest;
    if old.status='pending' and new.status='approved' and jsonb_array_length(old.upload_manifest)>0 then
      if exists (
        select 1 from (
          select trim(item->>'path') as filename, count(*) as needed
            from jsonb_array_elements(old.upload_manifest) item group by 1
        ) expected where expected.needed > (
          select count(*) from public.media_assets m
          where m.provider_application_id=old.id and m.owner_id=old.applicant_id
          and m.category='identity_document' and m.visibility='private' and m.status='active'
          and m.original_filename=expected.filename
        )
      ) then raise exception 'Application documents still uploading'; end if;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.check_application_uploads() from public,anon,authenticated;
create or replace trigger application_uploads_guard before insert or update on public.provider_applications
  for each row execute function public.check_application_uploads();

revoke all on function public.save_provider_profile(jsonb),public.replace_provider_amenities(uuid,jsonb),
  public.remove_provider_service_media(uuid,uuid,uuid[]) from public,anon;
grant execute on function public.save_provider_profile(jsonb),public.replace_provider_amenities(uuid,jsonb),
  public.remove_provider_service_media(uuid,uuid,uuid[]) to authenticated;

-- Store only event keys, never notification text, receipt data or contact details.
create table if not exists public.notification_acknowledgements (
  recipient uuid not null default auth.uid() references auth.users(id) on delete cascade,
  event_key text not null check (length(event_key) between 1 and 160),
  read_at timestamptz not null default now(),
  primary key(recipient,event_key)
);
alter table public.notification_acknowledgements enable row level security;
revoke all on public.notification_acknowledgements from public,anon,authenticated;
grant select on public.notification_acknowledgements to authenticated;
drop policy if exists own_read_markers on public.notification_acknowledgements;
create policy own_read_markers on public.notification_acknowledgements for select to authenticated
  using (recipient=auth.uid());

create or replace function public.acknowledge_notifications(p_keys text[])
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid := auth.uid();
begin
  if actor is null or cardinality(p_keys) not between 1 and 500
     or not exists (select 1 from auth.users where id=actor and email_confirmed_at is not null) then
    raise exception 'Invalid notification selection';
  end if;
  if public.consume_marketplace_limit('notification:'||actor::text,60,60)>0 then
    raise exception 'Please retry shortly' using errcode='PT429';
  end if;
  insert into public.notification_acknowledgements(recipient,event_key)
    select actor,k from unnest(p_keys) k on conflict do nothing;
end $$;
revoke all on function public.acknowledge_notifications(text[]) from public,anon;
grant execute on function public.acknowledge_notifications(text[]) to authenticated;

commit;
