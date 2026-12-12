-- Live passenger/driver ride matching for SAFAR.
-- Apply this migration in the SAFAR Supabase project's SQL Editor.

alter table public.driver_applications
  drop constraint if exists driver_applications_vehicle_type_check;

alter table public.driver_applications
  add constraint driver_applications_vehicle_type_check
  check (vehicle_type in (
    'car', 'motorcycle', 'rickshaw',
    'bike', 'mini', 'car_ac', 'cargo', 'rent_a_car'
  ));

create table public.driver_presence (
  user_id uuid primary key references auth.users (id) on delete cascade,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  service_categories text[] not null default '{}',
  is_online boolean not null default false,
  updated_at timestamptz not null default now()
);

create index driver_presence_online_updated_at_idx
  on public.driver_presence (is_online, updated_at desc);

create table public.ride_requests (
  id uuid primary key default gen_random_uuid(),
  passenger_id uuid not null references auth.users (id) on delete cascade,
  driver_id uuid references auth.users (id) on delete set null,
  service_category text not null check (service_category in ('bike', 'mini', 'car_ac', 'cargo', 'rent_a_car')),
  pickup_latitude double precision not null check (pickup_latitude between -90 and 90),
  pickup_longitude double precision not null check (pickup_longitude between -180 and 180),
  pickup_label text not null check (char_length(trim(pickup_label)) between 2 and 160),
  destination_latitude double precision not null check (destination_latitude between -90 and 90),
  destination_longitude double precision not null check (destination_longitude between -180 and 180),
  destination_label text not null check (char_length(trim(destination_label)) between 2 and 160),
  fare_offer integer not null check (fare_offer between 50 and 1000000),
  status text not null default 'open' check (status in ('open', 'accepted', 'cancelled', 'completed')),
  route_geometry jsonb,
  route_distance_m integer,
  route_duration_s integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (passenger_id <> driver_id),
  check (
    route_geometry is null or (
      jsonb_typeof(route_geometry) = 'object'
      and route_geometry ->> 'type' = 'LineString'
      and jsonb_typeof(route_geometry -> 'coordinates') = 'array'
    )
  )
);

create index ride_requests_open_category_created_idx
  on public.ride_requests (service_category, created_at desc)
  where status = 'open';
create index ride_requests_passenger_created_idx
  on public.ride_requests (passenger_id, created_at desc);
create index ride_requests_driver_status_idx
  on public.ride_requests (driver_id, status);

create trigger ride_requests_set_updated_at
before update on public.ride_requests
for each row execute function public.set_safar_updated_at();

alter table public.driver_presence enable row level security;
alter table public.ride_requests enable row level security;
revoke all on public.driver_presence from anon, authenticated;
revoke all on public.ride_requests from anon, authenticated;
grant select on public.ride_requests to authenticated;

create or replace function public.safar_distance_m(
  p_latitude_a double precision,
  p_longitude_a double precision,
  p_latitude_b double precision,
  p_longitude_b double precision
)
returns double precision
language sql
immutable
set search_path = ''
as $$
  select 6371000 * 2 * asin(least(1::double precision, sqrt(
    power(sin(radians(p_latitude_b - p_latitude_a) / 2), 2)
    + cos(radians(p_latitude_a)) * cos(radians(p_latitude_b))
      * power(sin(radians(p_longitude_b - p_longitude_a) / 2), 2)
  )));
$$;

create or replace function public.can_driver_view_safar_ride(p_ride_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.ride_requests as r
    join public.driver_presence as dp on dp.user_id = auth.uid()
    join public.driver_applications as da on da.user_id = dp.user_id
    where r.id = p_ride_id
      and r.status = 'open'
      and da.status = 'approved'
      and dp.is_online
      and dp.updated_at > now() - interval '60 seconds'
      and r.service_category = any(dp.service_categories)
      and public.safar_distance_m(r.pickup_latitude, r.pickup_longitude, dp.latitude, dp.longitude) <= 8000
  );
$$;

revoke all on function public.safar_distance_m(double precision, double precision, double precision, double precision) from public;
revoke all on function public.can_driver_view_safar_ride(uuid) from public;
grant execute on function public.can_driver_view_safar_ride(uuid) to authenticated;

create policy "Ride owners and matching nearby drivers can read a ride"
  on public.ride_requests for select to authenticated
  using (
    passenger_id = auth.uid()
    or driver_id = auth.uid()
    or public.can_driver_view_safar_ride(id)
  );

create or replace function public.set_safar_driver_presence(
  p_latitude double precision,
  p_longitude double precision,
  p_is_online boolean,
  p_service_categories text[] default '{}'
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  driver_id uuid := auth.uid();
  vehicle text;
  allowed_categories text[];
begin
  if driver_id is null then raise exception 'Sign in before going online'; end if;
  if p_latitude not between -90 and 90 or p_longitude not between -180 and 180 then
    raise exception 'Driver location is invalid';
  end if;

  select da.vehicle_type into vehicle
  from public.driver_applications as da
  where da.user_id = driver_id and da.status = 'approved';
  if vehicle is null then raise exception 'Only verified SAFAR drivers can go online'; end if;

  allowed_categories := case vehicle
    when 'car' then array['mini', 'car_ac', 'rent_a_car']
    when 'mini' then array['mini']
    when 'car_ac' then array['car_ac', 'rent_a_car']
    when 'rent_a_car' then array['rent_a_car']
    when 'motorcycle' then array['bike']
    when 'bike' then array['bike']
    when 'rickshaw' then array['cargo']
    when 'cargo' then array['cargo']
    else array[]::text[]
  end;

  if p_is_online and (
    coalesce(cardinality(p_service_categories), 0) = 0
    or not (p_service_categories <@ allowed_categories)
  ) then
    raise exception 'Choose a ride type supported by your verified vehicle';
  end if;

  insert into public.driver_presence (user_id, latitude, longitude, service_categories, is_online, updated_at)
  values (
    driver_id,
    p_latitude,
    p_longitude,
    case when p_is_online then p_service_categories else array[]::text[] end,
    p_is_online,
    now()
  )
  on conflict (user_id) do update set
    latitude = excluded.latitude,
    longitude = excluded.longitude,
    service_categories = excluded.service_categories,
    is_online = excluded.is_online,
    updated_at = now();
end;
$$;

create or replace function public.create_safar_ride(
  p_service_category text,
  p_pickup_latitude double precision,
  p_pickup_longitude double precision,
  p_pickup_label text,
  p_destination_latitude double precision,
  p_destination_longitude double precision,
  p_destination_label text,
  p_fare_offer integer
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  passenger uuid := auth.uid();
  new_ride_id uuid;
begin
  if passenger is null then raise exception 'Sign in before requesting a ride'; end if;
  if p_service_category not in ('bike', 'mini', 'car_ac', 'cargo', 'rent_a_car') then
    raise exception 'Choose a valid SAFAR ride type';
  end if;
  if p_pickup_latitude not between -90 and 90 or p_destination_latitude not between -90 and 90
     or p_pickup_longitude not between -180 and 180 or p_destination_longitude not between -180 and 180 then
    raise exception 'Pickup or destination coordinates are invalid';
  end if;
  if char_length(trim(p_pickup_label)) not between 2 and 160
     or char_length(trim(p_destination_label)) not between 2 and 160 then
    raise exception 'Enter a pickup and destination label';
  end if;
  if p_fare_offer not between 50 and 1000000 then raise exception 'Fare offer must be at least PKR 50'; end if;

  insert into public.ride_requests (
    passenger_id, service_category, pickup_latitude, pickup_longitude, pickup_label,
    destination_latitude, destination_longitude, destination_label, fare_offer
  ) values (
    passenger, p_service_category, p_pickup_latitude, p_pickup_longitude, trim(p_pickup_label),
    p_destination_latitude, p_destination_longitude, trim(p_destination_label), p_fare_offer
  ) returning id into new_ride_id;

  return new_ride_id;
end;
$$;

create or replace function public.get_nearby_safar_drivers(p_ride_id uuid)
returns table (
  latitude double precision,
  longitude double precision,
  service_category text,
  distance_m double precision
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  ride public.ride_requests%rowtype;
begin
  select * into ride from public.ride_requests as r
  where r.id = p_ride_id and r.passenger_id = auth.uid();
  if not found then raise exception 'Ride was not found for this passenger'; end if;
  if ride.status not in ('open', 'accepted') then return; end if;

  if ride.status = 'accepted' then
    return query
    select round(dp.latitude::numeric, 3)::double precision,
           round(dp.longitude::numeric, 3)::double precision,
           ride.service_category,
           public.safar_distance_m(ride.pickup_latitude, ride.pickup_longitude, dp.latitude, dp.longitude)
    from public.driver_presence as dp
    where dp.user_id = ride.driver_id
      and dp.is_online
      and dp.updated_at > now() - interval '60 seconds';
    return;
  end if;

  return query
  select round(dp.latitude::numeric, 3)::double precision,
         round(dp.longitude::numeric, 3)::double precision,
         ride.service_category,
         public.safar_distance_m(ride.pickup_latitude, ride.pickup_longitude, dp.latitude, dp.longitude)
  from public.driver_presence as dp
  join public.driver_applications as da on da.user_id = dp.user_id
  where dp.is_online
    and dp.updated_at > now() - interval '60 seconds'
    and da.status = 'approved'
    and ride.service_category = any(dp.service_categories)
    and public.safar_distance_m(ride.pickup_latitude, ride.pickup_longitude, dp.latitude, dp.longitude) <= 8000
  order by public.safar_distance_m(ride.pickup_latitude, ride.pickup_longitude, dp.latitude, dp.longitude)
  limit 30;
end;
$$;

create or replace function public.accept_safar_ride(p_ride_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  driver uuid := auth.uid();
  ride public.ride_requests%rowtype;
  presence public.driver_presence%rowtype;
begin
  if driver is null then raise exception 'Sign in before accepting a ride'; end if;
  select * into ride from public.ride_requests as r where r.id = p_ride_id for update;
  if not found or ride.status <> 'open' then raise exception 'This ride has already been accepted or closed'; end if;
  if ride.passenger_id = driver then raise exception 'You cannot accept your own ride'; end if;
  if not exists (
    select 1 from public.driver_applications as da where da.user_id = driver and da.status = 'approved'
  ) then raise exception 'Only verified SAFAR drivers can accept rides'; end if;

  select * into presence from public.driver_presence as dp where dp.user_id = driver;
  if not found or not presence.is_online or presence.updated_at <= now() - interval '60 seconds'
     or not (ride.service_category = any(presence.service_categories)) then
    raise exception 'Go online for this ride type and refresh your location first';
  end if;
  if public.safar_distance_m(ride.pickup_latitude, ride.pickup_longitude, presence.latitude, presence.longitude) > 8000 then
    raise exception 'This ride is outside your nearby area';
  end if;

  update public.ride_requests set driver_id = driver, status = 'accepted'
  where id = p_ride_id and status = 'open';
  if not found then raise exception 'Another driver accepted this ride first'; end if;
end;
$$;

create or replace function public.select_safar_ride_route(
  p_ride_id uuid,
  p_route_geometry jsonb,
  p_distance_m integer,
  p_duration_s integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Sign in before selecting a route'; end if;
  if p_route_geometry is null
     or jsonb_typeof(p_route_geometry) <> 'object'
     or p_route_geometry ->> 'type' <> 'LineString'
     or jsonb_typeof(p_route_geometry -> 'coordinates') <> 'array'
     or jsonb_array_length(p_route_geometry -> 'coordinates') not between 2 and 5000
     or p_distance_m <= 0 or p_duration_s <= 0 then
    raise exception 'The selected route is invalid';
  end if;

  update public.ride_requests
  set route_geometry = p_route_geometry,
      route_distance_m = p_distance_m,
      route_duration_s = p_duration_s
  where id = p_ride_id and driver_id = auth.uid() and status = 'accepted';
  if not found then raise exception 'Only the driver who accepted this ride can select its route'; end if;
end;
$$;

create or replace function public.cancel_safar_ride(p_ride_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.ride_requests set status = 'cancelled'
  where id = p_ride_id and passenger_id = auth.uid() and status = 'open';
  if not found then raise exception 'Only an open ride can be cancelled by its passenger'; end if;
end;
$$;

revoke all on function public.set_safar_driver_presence(double precision, double precision, boolean, text[]) from public;
revoke all on function public.create_safar_ride(text, double precision, double precision, text, double precision, double precision, text, integer) from public;
revoke all on function public.get_nearby_safar_drivers(uuid) from public;
revoke all on function public.accept_safar_ride(uuid) from public;
revoke all on function public.select_safar_ride_route(uuid, jsonb, integer, integer) from public;
revoke all on function public.cancel_safar_ride(uuid) from public;
grant execute on function public.set_safar_driver_presence(double precision, double precision, boolean, text[]) to authenticated;
grant execute on function public.create_safar_ride(text, double precision, double precision, text, double precision, double precision, text, integer) to authenticated;
grant execute on function public.get_nearby_safar_drivers(uuid) to authenticated;
grant execute on function public.accept_safar_ride(uuid) to authenticated;
grant execute on function public.select_safar_ride_route(uuid, jsonb, integer, integer) to authenticated;
grant execute on function public.cancel_safar_ride(uuid) to authenticated;

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'ride_requests'
  ) then
    alter publication supabase_realtime add table public.ride_requests;
  end if;
end;
$$;
