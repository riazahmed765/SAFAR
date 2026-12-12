-- Participant cancellation for legacy email rides; preserve terminal states.
create or replace function public.cancel_safar_ride(p_ride_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  ride public.ride_requests%rowtype;
begin
  if actor is null then raise exception 'Sign in before cancelling a ride'; end if;
  select * into ride from public.ride_requests
  where id = p_ride_id and (passenger_id = actor or driver_id = actor) for update;
  if not found then raise exception 'This ride is unavailable or does not belong to your account'; end if;
  if ride.status = 'cancelled' then return; end if;
  if ride.status = 'completed' then raise exception 'A completed ride cannot be cancelled'; end if;
  if ride.status = 'open' and ride.passenger_id <> actor then
    raise exception 'Only the passenger can cancel a ride before acceptance';
  end if;
  if ride.status not in ('open', 'accepted') then raise exception 'This ride can no longer be cancelled'; end if;
  update public.ride_requests set status = 'cancelled' where id = ride.id;
end;
$$;
revoke all on function public.cancel_safar_ride(uuid) from public;
grant execute on function public.cancel_safar_ride(uuid) to authenticated;
notify pgrst, 'reload schema';
