export type SafarProfile = {
  id: string;
  full_name: string;
  phone: string | null;
  is_admin: boolean;
};

export type DriverReviewStatus = 'pending' | 'approved' | 'rejected';
export type DriverVehicleType = 'bike' | 'mini' | 'car_ac' | 'cargo' | 'rent_a_car' | 'car' | 'motorcycle' | 'rickshaw';

export type DriverApplication = {
  id: string;
  user_id: string;
  full_name: string;
  phone: string;
  national_id: string;
  license_number: string;
  vehicle_type: DriverVehicleType;
  vehicle_make: string;
  vehicle_model: string;
  vehicle_color: string;
  plate_number: string;
  service_city: string | null;
  service_areas: string[] | null;
  driver_photo_path: string | null;
  cnic_front_path: string | null;
  cnic_back_path: string | null;
  license_photo_path: string | null;
  status: DriverReviewStatus;
  admin_note: string | null;
  reviewed_at: string | null;
  created_at: string;
};

export type DriverApplicationInput = Pick<
  DriverApplication,
  | 'full_name'
  | 'phone'
  | 'national_id'
  | 'license_number'
  | 'vehicle_type'
  | 'vehicle_make'
  | 'vehicle_model'
  | 'vehicle_color'
  | 'plate_number'
> & {
  service_city: string;
  service_areas: string[];
};
