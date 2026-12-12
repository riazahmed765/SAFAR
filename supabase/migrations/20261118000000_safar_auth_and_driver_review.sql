create type public.driver_review_status as enum ('pending', 'approved', 'rejected');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  phone text,
  is_admin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.driver_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  full_name text not null check (char_length(trim(full_name)) between 2 and 100),
  phone text not null check (char_length(trim(phone)) between 7 and 30),
  national_id text not null check (national_id ~ '^[0-9]{13}$'),
  license_number text not null check (char_length(trim(license_number)) between 3 and 60),
  vehicle_type text not null check (vehicle_type in ('car', 'motorcycle', 'rickshaw')),
  vehicle_make text not null check (char_length(trim(vehicle_make)) between 1 and 60),
  vehicle_model text not null check (char_length(trim(vehicle_model)) between 1 and 60),
  vehicle_color text not null check (char_length(trim(vehicle_color)) between 1 and 40),
  plate_number text not null check (char_length(trim(plate_number)) between 2 and 30),
  status public.driver_review_status not null default 'pending',
  admin_note text,
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index driver_applications_status_created_at_idx
  on public.driver_applications (status, created_at);

create or replace function public.set_safar_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_safar_updated_at();

create trigger driver_applications_set_updated_at
before update on public.driver_applications
for each row execute function public.set_safar_updated_at();

create or replace function public.handle_new_safar_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name)
  values (
    new.id,
    coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
      nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
      ''
    )
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_safar_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_safar_user();

create or replace function public.is_safar_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.is_admin from public.profiles as p where p.id = auth.uid()),
    false
  );
$$;

revoke all on function public.is_safar_admin() from public;
grant execute on function public.is_safar_admin() to authenticated;

alter table public.profiles enable row level security;
alter table public.driver_applications enable row level security;

revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (full_name, phone) on public.profiles to authenticated;

create policy "Users read their own SAFAR profile; admins can read profiles"
  on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_safar_admin());

create policy "Users update their own basic profile fields"
  on public.profiles for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

revoke all on public.driver_applications from anon, authenticated;
grant select on public.driver_applications to authenticated;

create policy "Applicants and SAFAR admins read driver applications"
  on public.driver_applications for select to authenticated
  using (user_id = auth.uid() or public.is_safar_admin());

create or replace function public.submit_driver_application(
  p_full_name text,
  p_phone text,
  p_national_id text,
  p_license_number text,
  p_vehicle_type text,
  p_vehicle_make text,
  p_vehicle_model text,
  p_vehicle_color text,
  p_plate_number text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  applicant_id uuid := auth.uid();
  application_id uuid;
begin
  if applicant_id is null then
    raise exception 'Sign in before applying to drive';
  end if;

  insert into public.driver_applications (
    user_id, full_name, phone, national_id, license_number,
    vehicle_type, vehicle_make, vehicle_model, vehicle_color, plate_number, status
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

revoke all on function public.submit_driver_application(text, text, text, text, text, text, text, text, text) from public;
grant execute on function public.submit_driver_application(text, text, text, text, text, text, text, text, text) to authenticated;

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
