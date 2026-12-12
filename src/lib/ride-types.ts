export const SERVICE_CATEGORIES = [
  { id: 'bike', label: 'Bike', detail: 'Quick trips', icon: '🏍' },
  { id: 'mini', label: 'Mini', detail: 'Affordable car', icon: '🚗' },
  { id: 'car_ac', label: 'Car with AC', detail: 'Comfort ride', icon: '❄' },
  { id: 'cargo', label: 'Cargo', detail: 'Move goods', icon: '📦' },
  { id: 'rent_a_car', label: 'Rent a car', detail: 'Car with driver', icon: '🚘' },
] as const;

export type ServiceCategory = (typeof SERVICE_CATEGORIES)[number]['id'];
export type RideStatus = 'open' | 'accepted' | 'cancelled' | 'completed';
export type RideCoordinate = { latitude: number; longitude: number };

export type RideRequest = {
  id: string;
  passenger_id: string;
  driver_id: string | null;
  service_category: ServiceCategory;
  pickup_latitude: number;
  pickup_longitude: number;
  pickup_label: string;
  destination_latitude: number;
  destination_longitude: number;
  destination_label: string;
  fare_offer: number;
  status: RideStatus;
  route_geometry: { type: 'LineString'; coordinates: [number, number][] } | null;
  route_distance_m: number | null;
  route_duration_s: number | null;
  created_at: string;
  updated_at: string;
};

export type NearbyDriver = {
  latitude: number;
  longitude: number;
  service_category: ServiceCategory;
  distance_m: number;
};

export type RideDriverContact = {
  driver_id: string;
  driver_name: string;
  phone: string;
};

export type RideRoute = {
  geometry: { type: 'LineString'; coordinates: [number, number][] };
  distance: number;
  duration: number;
};

export const DRIVER_VEHICLE_CATEGORIES: Record<string, ServiceCategory[]> = {
  bike: ['bike'],
  motorcycle: ['bike'],
  mini: ['mini'],
  car: ['mini', 'car_ac', 'rent_a_car'],
  car_ac: ['car_ac', 'rent_a_car'],
  cargo: ['cargo'],
  rickshaw: ['cargo'],
  rent_a_car: ['rent_a_car'],
};

export function getDriverServiceCategories(vehicleType: string | null | undefined): ServiceCategory[] {
  return DRIVER_VEHICLE_CATEGORIES[vehicleType ?? ''] ?? [];
}

export function isServiceCategory(value: string): value is ServiceCategory {
  return SERVICE_CATEGORIES.some((category) => category.id === value);
}
