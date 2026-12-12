-- Run after the SAFAR live rides migration. Safe to run again.
-- Only the passenger of an accepted ride can retrieve its approved driver's contact.
-- No new read policy is added to private profiles or driver verification documents.
begin;

create or replace function public.get_safar_ride_driver_contact(p_ride_id uuid)
returns table (driver_id uuid, driver_name text, phone text)
language sql
stable
security definer
set search_path = ''
as $$
  select da.user_id, da.full_name, da.phone
  from public.ride_requests as ride
  join public.driver_applications as da on da.user_id = ride.driver_id
  where ride.id = p_ride_id
    and ride.passenger_id = auth.uid()
    and ride.status = 'accepted'
    and da.status = 'approved';
$$;

revoke all on function public.get_safar_ride_driver_contact(uuid) from public, anon;
grant execute on function public.get_safar_ride_driver_contact(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
