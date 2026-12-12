import { supabase } from './supabase';
import type { NearbyDriver, RideCoordinate, RideDriverContact, RideRequest, RideRoute, ServiceCategory } from '../lib/ride-types';

function requireSupabase() {
  if (!supabase) throw new Error('SAFAR live rides need a connection to the Supabase project.');
  return supabase;
}

export async function createRideRequest(input: {
  category: ServiceCategory;
  pickup: RideCoordinate;
  pickupLabel: string;
  destination: RideCoordinate;
  destinationLabel: string;
  fareOffer: number;
}) {
  const { data, error } = await requireSupabase().rpc('create_safar_ride', {
    p_service_category: input.category,
    p_pickup_latitude: input.pickup.latitude,
    p_pickup_longitude: input.pickup.longitude,
    p_pickup_label: input.pickupLabel,
    p_destination_latitude: input.destination.latitude,
    p_destination_longitude: input.destination.longitude,
    p_destination_label: input.destinationLabel,
    p_fare_offer: input.fareOffer,
  });
  if (error) throw error;
  return data as string;
}

export async function getRideRequest(rideId: string) {
  const { data, error } = await requireSupabase()
    .from('ride_requests')
    .select('*')
    .eq('id', rideId)
    .single();
  if (error) throw error;
  return data as RideRequest;
}

export async function getPassengerActiveRide(passengerId: string) {
  const { data, error } = await requireSupabase()
    .from('ride_requests')
    .select('*')
    .eq('passenger_id', passengerId)
    .in('status', ['open', 'accepted'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data as RideRequest | null;
}

export async function getNearbyDrivers(rideId: string) {
  const { data, error } = await requireSupabase().rpc('get_nearby_safar_drivers', { p_ride_id: rideId });
  if (error) throw error;
  return (data ?? []) as NearbyDriver[];
}

export async function getRideDriverContact(rideId: string): Promise<RideDriverContact | null> {
  const { data, error } = await requireSupabase().rpc('get_safar_ride_driver_contact', { p_ride_id: rideId });
  if (error) {
    if (error.code === 'PGRST202' || error.code === '42883') {
      throw new Error('Driver contact is not available yet. Please try again shortly.');
    }
    throw new Error('Could not load your driver contact. Check your connection and try again.');
  }
  return (data?.[0] as RideDriverContact | undefined) ?? null;
}

export async function cancelRideRequest(rideId: string, reason:string) {
  const value=reason.trim();
  if(value.length<3||value.length>500)throw new Error('Enter a cancellation reason between 3 and 500 characters.');
  const { data,error } = await requireSupabase().rpc('cancel_safar_ride_with_reason', { p_ride_id: rideId,p_reason:value });
  if(error){
    if(error.code==='PGRST202'||error.code==='42883')throw new Error('Ride cancellation is awaiting a SAFAR service update. Please contact support.');
    throw new Error(error.message||'Could not cancel this ride.');
  }
  if(data?.id!==rideId||data?.status!=='cancelled')throw new Error('Cancellation was not confirmed. Please refresh the ride and try again.');
  return data as {id:string;status:'cancelled';reason:string|null};
}

export async function setDriverPresence(input: {
  position: RideCoordinate;
  online: boolean;
  categories: ServiceCategory[];
}) {
  const { error } = await requireSupabase().rpc('set_safar_driver_presence', {
    p_latitude: input.position.latitude,
    p_longitude: input.position.longitude,
    p_is_online: input.online,
    p_service_categories: input.categories,
  });
  if (error) throw error;
}

export async function getDriverOffers(categories: ServiceCategory[]) {
  if (categories.length === 0) return [] as RideRequest[];
  const { data, error } = await requireSupabase()
    .from('ride_requests')
    .select('*')
    .eq('status', 'open')
    .in('service_category', categories)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as RideRequest[];
}

export async function getDriverActiveRides() {
  const { data, error } = await requireSupabase()
    .from('ride_requests')
    .select('*')
    .eq('status', 'accepted')
    .order('updated_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as RideRequest[];
}

export async function acceptRideRequest(rideId: string) {
  const { error } = await requireSupabase().rpc('accept_safar_ride', { p_ride_id: rideId });
  if (error) throw error;
}

export async function saveSelectedRideRoute(rideId: string, route: RideRoute) {
  const { error } = await requireSupabase().rpc('select_safar_ride_route', {
    p_ride_id: rideId,
    p_route_geometry: route.geometry,
    p_distance_m: Math.round(route.distance),
    p_duration_s: Math.round(route.duration),
  });
  if (error) throw error;
}

export function subscribeToRide(rideId: string, onChange: () => void) {
  return requireSupabase()
    .channel(`safar-ride-${rideId}`)
    .on('postgres_changes', {
      event: 'UPDATE', schema: 'public', table: 'ride_requests', filter: `id=eq.${rideId}`,
    }, onChange)
    .subscribe();
}

export function subscribeToRideOffers(onChange: () => void) {
  return requireSupabase()
    .channel('safar-driver-offers')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'ride_requests' }, onChange)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'ride_requests' }, onChange)
    .subscribe();
}

export function removeRideSubscription(channel: ReturnType<typeof subscribeToRide>) {
  if (supabase) void supabase.removeChannel(channel);
}

export async function loadRideAlternatives(ride: Pick<RideRequest,'pickup_longitude'|'pickup_latitude'|'destination_longitude'|'destination_latitude'>): Promise<RideRoute[]> {
  const coordinates = `${ride.pickup_longitude},${ride.pickup_latitude};${ride.destination_longitude},${ride.destination_latitude}`;
  const routeBase = (process.env.EXPO_PUBLIC_ROUTING_URL?.trim() || 'https://router.project-osrm.org').replace(/\/$/, '');
  const url = new URL(`${routeBase}/route/v1/driving/${coordinates}`);
  url.searchParams.set('alternatives', '3');
  url.searchParams.set('steps', 'false');
  url.searchParams.set('geometries', 'geojson');
  url.searchParams.set('overview', 'simplified');
  const response = await fetch(url.toString(), {signal:AbortSignal.timeout(15000)});
  if (!response.ok) throw new Error('Route service could not load routes right now.');
  const result = await response.json() as {
    code?: string;
    routes?: { geometry?: RideRoute['geometry']; distance?: number; duration?: number }[];
  };
  const routes = (result.routes ?? []).filter((item): item is { geometry: RideRoute['geometry']; distance: number; duration: number } =>
    item.geometry?.type === 'LineString' && Array.isArray(item.geometry.coordinates) &&
    typeof item.distance === 'number' && typeof item.duration === 'number');
  if (result.code !== 'Ok' || routes.length === 0) throw new Error('No driving route was found between these places.');
  return routes;
}

