import SafarLocation from '../../modules/safar-location/src';
export type { GpsPosition } from '../../modules/safar-location/src';

export const requestGpsPermission = () => SafarLocation.requestPermissionAsync();
export const getGpsPosition = () => SafarLocation.getCurrentPositionAsync();
