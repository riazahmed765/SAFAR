import { normalizePakistanPhone } from '@safar/shared';
import type { Database } from '../server/src/db.js';

export async function seedDevelopment(db: Database, adminPhone: string) {
  const phone = normalizePakistanPhone(adminPhone);
  if (!phone) throw new Error('SEED_ADMIN_PHONE must be a Pakistani mobile number.');
  const linkedAdmin=await db.user.findFirst({where:{supabaseUserId:{not:null},roles:{has:'ADMIN'}}});
  const admin = linkedAdmin??await db.user.upsert({ where: { phone }, create: { phone, fullName: 'SAFAR Demo Admin', roles: ['ADMIN', 'PASSENGER'], phoneVerifiedAt: new Date() }, update: {} });
  if (!admin.roles.includes('ADMIN')) throw new Error('Seed phone already belongs to a non-admin account. Choose another seed number.');
  const passenger = await db.user.upsert({ where: { phone: '+923000000002' }, create: { phone: '+923000000002', fullName: 'Demo Passenger', roles: ['PASSENGER'], phoneVerifiedAt: new Date() }, update: {} });
  const driver = await db.user.upsert({ where: { phone: '+923000000003' }, create: { phone: '+923000000003', fullName: 'Demo Verified Driver', roles: ['DRIVER'], phoneVerifiedAt: new Date() }, update: {} });
  const pending = await db.user.upsert({ where: { phone: '+923000000004' }, create: { phone: '+923000000004', fullName: 'Demo Pending Driver', roles: ['DRIVER'], phoneVerifiedAt: new Date() }, update: {} });
  const driverProfile = await db.driverProfile.upsert({ where: { userId: driver.id }, create: { userId: driver.id, status: 'VERIFIED', serviceCity: 'Islamabad', serviceAreas: ['F-7', 'Blue Area'] }, update: {} });
  await db.driverProfile.upsert({ where: { userId: pending.id }, create: { userId: pending.id, status: 'PENDING' }, update: {} });
  await db.vehicle.upsert({ where: { driverId: driverProfile.id }, create: { driverId: driverProfile.id, category: 'MINI', make: 'Suzuki', model: 'Alto', color: 'White', plateNumber: 'DEMO-001' }, update: {} });
  for (const user of [passenger, driver, pending]) await db.wallet.upsert({ where: { userId: user.id }, create: { userId: user.id }, update: {} });
  await db.wallet.upsert({ where: { systemKey: 'commission' }, create: { systemKey: 'commission', kind: 'PLATFORM_REVENUE' }, update: {} });
  await db.wallet.upsert({ where: { systemKey: 'clearing' }, create: { systemKey: 'clearing', kind: 'PAYMENT_CLEARING' }, update: {} });
  await db.commissionPolicy.upsert({ where: { id: 'global' }, create: { id: 'global' }, update: {} });
  for (const category of ['BIKE', 'MINI', 'CAR_AC', 'CARGO', 'RENT_A_CAR'] as const) {
    await db.fareSetting.upsert({ where: { category }, create: { category, basePaise: 10000n, perKmPaise: 3500n, perMinutePaise: 300n, minimumPaise: 15000n }, update: {} });
  }
  await db.ride.upsert({ where: { id: '00000000-0000-4000-8000-000000000001' }, create: {
    id: '00000000-0000-4000-8000-000000000001', passengerId: passenger.id, category: 'MINI',
    pickupLabel: 'F-7 Markaz, Islamabad', pickupLatitude: 33.7201, pickupLongitude: 73.0577,
    dropoffLabel: 'Blue Area, Islamabad', dropoffLatitude: 33.7077, dropoffLongitude: 73.0492,
    distanceMeters: 3500, durationSeconds: 720, suggestedFarePaise: 50000n, offeredFarePaise: 45000n,
  }, update: {} });
  return { admin, passenger, driver, pending };
}
