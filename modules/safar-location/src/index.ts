import { requireNativeModule } from 'expo-modules-core';

export type GpsPosition = {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  timestamp: number;
  provider: 'gps' | 'browser';
};

type SafarLocationModule = {
  requestPermissionAsync: () => Promise<{ granted: boolean; canAskAgain: boolean }>;
  getCurrentPositionAsync: () => Promise<GpsPosition>;
};

export default requireNativeModule<SafarLocationModule>('SafarLocation');
