-- Private driver identity uploads and service-area selection for SAFAR.

alter table public.driver_applications
  add column if not exists service_city text,
  add column if not exists service_areas text[],
  add column if not exists driver_photo_path text,
  add column if not exists cnic_front_path text,
  add column if not exists cnic_back_path text,
  add column if not exists license_photo_path text;

alter table public.driver_applications
  drop constraint if exists driver_applications_service_city_check,
  drop constraint if exists driver_applications_service_areas_check,
  drop constraint if exists driver_applications_driver_photo_path_check,
  drop constraint if exists driver_applications_cnic_front_path_check,
  drop constraint if exists driver_applications_cnic_back_path_check,
  drop constraint if exists driver_applications_license_photo_path_check;

alter table public.driver_applications
  add constraint driver_applications_service_city_check
    check (service_city is null or char_length(trim(service_city)) between 2 and 80),
  add constraint driver_applications_service_areas_check
    check (service_areas is null or cardinality(service_areas) between 1 and 12),
  add constraint driver_applications_driver_photo_path_check
    check (driver_photo_path is null or driver_photo_path = user_id::text || '/driver-photo'),
  add constraint driver_applications_cnic_front_path_check
    check (cnic_front_path is null or cnic_front_path = user_id::text || '/cnic-front'),
  add constraint driver_applications_cnic_back_path_check
    check (cnic_back_path is null or cnic_back_path = user_id::text || '/cnic-back'),
  add constraint driver_applications_license_photo_path_check
    check (license_photo_path is null or license_photo_path = user_id::text || '/license-photo');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'safar-driver-verification',
  'safar-driver-verification',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/gif']::text[]
)
on conflict (id) do update set
  name = excluded.name,
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Supabase manages RLS on storage.objects; add object policies without altering its table ownership or RLS setting.

drop policy if exists "Applicants and admins read SAFAR driver verification photos" on storage.objects;
create policy "Applicants and admins read SAFAR driver verification photos"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'safar-driver-verification'
    and (
      name in (
        auth.uid()::text || '/driver-photo',
        auth.uid()::text || '/cnic-front',
        auth.uid()::text || '/cnic-back',
        auth.uid()::text || '/license-photo'
      )
      or public.is_safar_admin()
    )
  );

drop policy if exists "Applicants upload their own SAFAR verification photos" on storage.objects;
create policy "Applicants upload their own SAFAR verification photos"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'safar-driver-verification'
    and name in (
      auth.uid()::text || '/driver-photo',
      auth.uid()::text || '/cnic-front',
      auth.uid()::text || '/cnic-back',
      auth.uid()::text || '/license-photo'
    )
  );

drop policy if exists "Applicants replace their own SAFAR verification photos" on storage.objects;
create policy "Applicants replace their own SAFAR verification photos"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'safar-driver-verification'
    and name in (
      auth.uid()::text || '/driver-photo',
      auth.uid()::text || '/cnic-front',
      auth.uid()::text || '/cnic-back',
      auth.uid()::text || '/license-photo'
    )
  )
  with check (
    bucket_id = 'safar-driver-verification'
    and name in (
      auth.uid()::text || '/driver-photo',
      auth.uid()::text || '/cnic-front',
      auth.uid()::text || '/cnic-back',
      auth.uid()::text || '/license-photo'
    )
  );

drop function if exists public.submit_driver_application(text, text, text, text, text, text, text, text, text);
drop function if exists public.submit_driver_application(text, text, text, text, text, text, text, text, text, text, text[]);

create function public.submit_driver_application(
  p_full_name text,
  p_phone text,
  p_national_id text,
  p_license_number text,
  p_vehicle_type text,
  p_vehicle_make text,
  p_vehicle_model text,
  p_vehicle_color text,
  p_plate_number text,
  p_service_city text,
  p_service_areas text[]
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  applicant_id uuid := auth.uid();
  application_id uuid;
  cleaned_areas text[];
begin
  if applicant_id is null then
    raise exception 'Sign in before applying to drive';
  end if;

  if char_length(trim(coalesce(p_service_city, ''))) not between 2 and 80 then
    raise exception 'Select the city where you want to drive';
  end if;

  select coalesce(array_agg(area_name order by area_name), array[]::text[])
    into cleaned_areas
  from (
    select distinct trim(area) as area_name
    from unnest(coalesce(p_service_areas, array[]::text[])) as submitted_area(area)
    where char_length(trim(area)) between 2 and 80
  ) as selected_areas;

  if cardinality(cleaned_areas) not between 1 and 12 then
    raise exception 'Select at least one driving area';
  end if;

  if (
    select count(*)
    from storage.objects
    where bucket_id = 'safar-driver-verification'
      and name in (
        applicant_id::text || '/driver-photo',
        applicant_id::text || '/cnic-front',
        applicant_id::text || '/cnic-back',
        applicant_id::text || '/license-photo'
      )
  ) <> 4 then
    raise exception 'Upload the driver photo, both CNIC sides, and driving licence photo first';
  end if;

  insert into public.driver_applications (
    user_id, full_name, phone, national_id, license_number,
    vehicle_type, vehicle_make, vehicle_model, vehicle_color, plate_number,
    service_city, service_areas,
    driver_photo_path, cnic_front_path, cnic_back_path, license_photo_path,
    status
  ) values (
    applicant_id,
    trim(p_full_name),
    trim(p_phone),
    regexp_replace(p_national_id, '[^0-9]', '', 'g'),
    trim(p_license_number),
    p_vehicle_type,
    trim(p_vehicle_make),
    trim(p_vehicle_model),
    trim(p_vehicle_color),
    upper(trim(p_plate_number)),
    trim(p_service_city),
    cleaned_areas,
    applicant_id::text || '/driver-photo',
    applicant_id::text || '/cnic-front',
    applicant_id::text || '/cnic-back',
    applicant_id::text || '/license-photo',
    'pending'
  )
  on conflict (user_id) do update set
    full_name = excluded.full_name,
    phone = excluded.phone,
    national_id = excluded.national_id,
    license_number = excluded.license_number,
    vehicle_type = excluded.vehicle_type,
    vehicle_make = excluded.vehicle_make,
    vehicle_model = excluded.vehicle_model,
    vehicle_color = excluded.vehicle_color,
    plate_number = excluded.plate_number,
    service_city = excluded.service_city,
    service_areas = excluded.service_areas,
    driver_photo_path = excluded.driver_photo_path,
    cnic_front_path = excluded.cnic_front_path,
    cnic_back_path = excluded.cnic_back_path,
    license_photo_path = excluded.license_photo_path,
    status = 'pending',
    admin_note = null,
    reviewed_by = null,
    reviewed_at = null
  where public.driver_applications.status in ('pending', 'rejected')
  returning id into application_id;

  if application_id is null then
    raise exception 'This driver account has already been approved';
  end if;

  update public.profiles
  set full_name = trim(p_full_name), phone = trim(p_phone)
  where id = applicant_id;

  return application_id;
end;
$$;

revoke all on function public.submit_driver_application(text, text, text, text, text, text, text, text, text, text, text[]) from public;
grant execute on function public.submit_driver_application(text, text, text, text, text, text, text, text, text, text, text[]) to authenticated;

create or replace function public.review_driver_application(
  p_application_id uuid,
  p_decision text,
  p_admin_note text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  reviewer_id uuid := auth.uid();
begin
  if reviewer_id is null or not public.is_safar_admin() then
    raise exception 'Only a SAFAR admin can review driver applications';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Review decision must be approved or rejected';
  end if;

  if p_decision = 'approved' and not exists (
    select 1
    from public.driver_applications as da
    where da.id = p_application_id
      and da.service_city is not null
      and coalesce(cardinality(da.service_areas), 0) > 0
      and da.driver_photo_path is not null
      and da.cnic_front_path is not null
      and da.cnic_back_path is not null
      and da.license_photo_path is not null
      and (
        select count(*)
        from storage.objects as so
        where so.bucket_id = 'safar-driver-verification'
          and so.name in (da.driver_photo_path, da.cnic_front_path, da.cnic_back_path, da.license_photo_path)
      ) = 4
  ) then
    raise exception 'Cannot approve this application until all verification photos and a service area are submitted';
  end if;

  update public.driver_applications
  set status = p_decision::public.driver_review_status,
      admin_note = nullif(trim(coalesce(p_admin_note, '')), ''),
      reviewed_by = reviewer_id,
      reviewed_at = now()
  where id = p_application_id and status = 'pending';

  if not found then
    raise exception 'Pending driver application was not found';
  end if;
end;
$$;

revoke all on function public.review_driver_application(uuid, text, text) from public;
grant execute on function public.review_driver_application(uuid, text, text) to authenticated;
