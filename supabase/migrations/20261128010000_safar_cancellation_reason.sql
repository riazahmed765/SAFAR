-- Apply in the existing SAFAR Supabase project. This file is self-contained.
alter table public.ride_requests add column if not exists cancellation_reason text;
alter table public.ride_requests add column if not exists cancelled_by uuid references auth.users(id) on delete set null;
alter table public.ride_requests add column if not exists cancelled_at timestamptz;

create or replace function public.cancel_safar_ride_with_reason(p_ride_id uuid,p_reason text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  ride public.ride_requests%rowtype;
  reason text := pg_catalog.btrim(p_reason);
begin
  if actor is null then raise exception 'Sign in before cancelling a ride'; end if;
  if reason is null or pg_catalog.char_length(reason) not between 3 and 500 then
    raise exception 'Enter a cancellation reason between 3 and 500 characters';
  end if;
  select * into ride from public.ride_requests
  where id=p_ride_id and (passenger_id=actor or driver_id=actor) for update;
  if not found then raise exception 'This ride is unavailable or does not belong to your account'; end if;
  if ride.status='completed' then raise exception 'A completed ride cannot be cancelled'; end if;
  if ride.status='open' and ride.passenger_id<>actor then
    raise exception 'Only the passenger can cancel a ride before acceptance';
  end if;
  if ride.status not in ('open','accepted','cancelled') then raise exception 'This ride can no longer be cancelled'; end if;
  if ride.status<>'cancelled' then
    update public.ride_requests set status='cancelled',cancellation_reason=reason,cancelled_by=actor,cancelled_at=pg_catalog.now()
    where id=ride.id returning * into ride;
  end if;
  return pg_catalog.jsonb_build_object('id',ride.id,'status',ride.status,'reason',ride.cancellation_reason,'cancelledBy',ride.cancelled_by,'cancelledAt',ride.cancelled_at);
end;
$$;
revoke all on function public.cancel_safar_ride_with_reason(uuid,text) from public;
grant execute on function public.cancel_safar_ride_with_reason(uuid,text) to authenticated;

-- Clients must collect a reason instead of silently using the old operation.
create or replace function public.cancel_safar_ride(p_ride_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$ begin raise exception 'Enter a cancellation reason using the updated SAFAR app'; end; $$;
revoke all on function public.cancel_safar_ride(uuid) from public;
grant execute on function public.cancel_safar_ride(uuid) to authenticated;
notify pgrst,'reload schema';
