import type { RideRequest } from './ride-types';

/** WhatsApp expects international digits without a plus or national trunk prefix. */
export function normalizeWhatsAppNumber(value: string): string | null {
  const input = value.trim();
  if (!input || !/^\+?[\d\s().-]+$/.test(input)) return null;
  let digits = input.replace(/\D/g, '');
  const international = input.startsWith('+') || digits.startsWith('00');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (!international && /^03\d{9}$/.test(digits)) digits = `92${digits.slice(1)}`;
  else if (!international && /^3\d{9}$/.test(digits)) digits = `92${digits}`;
  // Reject local landline numbers and common +92(0)... mistakes instead of dialing a different number.
  if (digits.startsWith('0') || digits.startsWith('920')) return null;
  if (digits.startsWith('923') && digits.length !== 12) return null;
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

export function driverWhatsAppUrl(phone: string, ride: Pick<RideRequest, 'id' | 'status' | 'driver_id' | 'pickup_label' | 'destination_label'>): string | null {
  const number = normalizeWhatsAppNumber(phone);
  if (!number || ride.status !== 'accepted' || !ride.driver_id) return null;
  const message = [
    'Assalam-o-Alaikum! Main aapki SAFAR ride ka passenger hoon.',
    `Pickup: ${ride.pickup_label}`,
    `Destination: ${ride.destination_label}`,
    `Ride: ${ride.id.slice(0, 8)}`,
  ].join('\n');
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}
