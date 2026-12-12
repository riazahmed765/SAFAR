import type { GpsPosition } from './gps.native';

export async function requestGpsPermission() {
  if (!globalThis.isSecureContext || !('geolocation' in navigator)) {
    return { granted: false, canAskAgain: false };
  }

  try {
    const permission = await navigator.permissions?.query({ name: 'geolocation' });
    if (permission?.state === 'denied') return { granted: false, canAskAgain: false };
  } catch {
    // Some browsers expose geolocation without the Permissions API.
  }

  return { granted: true, canAskAgain: true };
}

export async function getGpsPosition(): Promise<GpsPosition> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('GPS is unavailable in this browser.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords, timestamp }) => resolve({
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy: coords.accuracy,
        timestamp,
        provider: 'browser',
      }),
      (error) => {
        const message = error.code === 1
          ? 'Location permission is blocked. Allow Location for localhost in your browser site settings, then try again.'
          : error.code === 2
            ? 'The browser could not determine your location. Turn on device location services or try on your phone.'
            : error.code === 3
              ? 'Location lookup timed out. Turn on location services and try again.'
              : error.message;
        reject(new Error(message));
      },
      { enableHighAccuracy: false, timeout: 25000, maximumAge: 10000 },
    );
  });
}
