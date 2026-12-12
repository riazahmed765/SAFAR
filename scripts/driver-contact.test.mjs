import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeWhatsAppNumber, driverWhatsAppUrl } from '../src/lib/driver-contact.ts';

test('normalizes Pakistani local and international WhatsApp numbers', () => {
  for (const phone of ['0301 2345678', '3012345678', '+92 301-2345678', '0092 (301) 2345678', '923012345678']) {
    assert.equal(normalizeWhatsAppNumber(phone), '923012345678', phone);
  }
  assert.equal(normalizeWhatsAppNumber('+44 7700 900123'), '447700900123');
});

test('rejects incomplete numbers, extensions, and URL-like input', () => {
  for (const phone of ['', '1234', '0301234567', '+92 (0) 3012345678', '+9230123456789', '+1234567890123456', '03012345678 ext 1', 'javascript:1234567890', '0301/2345678']) {
    assert.equal(normalizeWhatsAppNumber(phone), null, phone);
  }
});

const ride = {
  id: 'a1b2c3d4-0000-4000-8000-000000000001', status: 'accepted', driver_id: 'driver-one',
  pickup_label: 'F-7 & Jinnah Market', destination_label: 'Shop #1 / Islamabad?',
};

test('prepares a correctly encoded chat for the assigned driver', () => {
  const url = new URL(driverWhatsAppUrl('03012345678', ride));
  assert.equal(url.origin, 'https://wa.me');
  assert.equal(url.pathname, '/923012345678');
  const message = url.searchParams.get('text');
  assert.ok(message.includes('Pickup: F-7 & Jinnah Market\n'));
  assert.ok(message.includes('Destination: Shop #1 / Islamabad?\n'));
  assert.ok(message.endsWith('Ride: a1b2c3d4'));
  assert.equal(url.searchParams.size, 1);
});

test('contact is unavailable before acceptance and after the ride ends', () => {
  for (const status of ['open', 'cancelled', 'completed']) {
    assert.equal(driverWhatsAppUrl('03012345678', { ...ride, status }), null);
  }
  assert.equal(driverWhatsAppUrl('03012345678', { ...ride, driver_id: null }), null);
  assert.equal(driverWhatsAppUrl('invalid', ride), null);
});
