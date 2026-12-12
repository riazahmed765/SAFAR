import {beforeAll,beforeEach,afterAll,it,expect} from 'vitest';
import request from 'supertest';
import pino from 'pino';
import {randomUUID} from 'node:crypto';
import {createTestDatabase,testConfig,TestRateLimiter} from './helpers.js';
import {FinanceService} from '../src/finance-service.js';
import {AuthService} from '../src/auth-service.js';
import {MockOtpProvider} from '../src/otp-provider.js';
import {createApp} from '../src/app.js';
let fixture:Awaited<ReturnType<typeof createTestDatabase>>,app:ReturnType<typeof createApp>,finance:FinanceService,adminId:string,driverId:string,paxId:string,paxToken:string,driverToken:string,otherToken:string,adminToken:string;
beforeAll(async()=>{fixture=await createTestDatabase();});afterAll(async()=>{await fixture?.close();});
beforeEach(async()=>{
 await fixture.db.$executeRawUnsafe('TRUNCATE users,ledger_journals,commission_policies,otp_challenges CASCADE');await fixture.db.$executeRawUnsafe('TRUNCATE wallets CASCADE');
 adminId=(await fixture.db.user.create({data:{phone:'+923000000071',roles:['ADMIN'],fullName:'Admin'}})).id;
 driverId=(await fixture.db.user.create({data:{phone:'+923000000072',roles:['DRIVER'],fullName:'Driver',driver:{create:{status:'VERIFIED',cnicEncrypted:'PRIVATE-CNIC',vehicle:{create:{category:'BIKE',make:'Honda',model:'125',color:'Red',plateNumber:'TEST-123'}}}}}})).id;
 paxId=(await fixture.db.user.create({data:{phone:'+923000000073',roles:['PASSENGER'],fullName:'Passenger'}})).id;
 await fixture.db.user.create({data:{phone:'+923000000074',roles:['PASSENGER'],fullName:'Other'}});
 const auth=new AuthService(fixture.db,testConfig(fixture.url),new TestRateLimiter(),new MockOtpProvider());finance=new FinanceService(fixture.db,auth.config);app=createApp(auth,pino({level:'silent'}),async()=> 'PONG');
 async function login(phone:string,role:'DRIVER'|'PASSENGER'|'ADMIN'){const o=await auth.requestOtp({phone,role,client:'NATIVE',locale:'en'},'test');return (await auth.verifyOtp(o.challengeId,o.developmentCode!,'test')).accessToken;}
 adminToken=await login('+923000000071','ADMIN');driverToken=await login('+923000000072','DRIVER');paxToken=await login('+923000000073','PASSENGER');otherToken=await login('+923000000074','PASSENGER');
 await finance.adjustment(adminId,driverId,{amountPaise:'100000',direction:'CREDIT',reason:'Synthetic fixture',idempotencyKey:randomUUID()});
});
async function ride(status:'ACCEPTED'|'STARTED'|'COMPLETED'='ACCEPTED'){return fixture.db.ride.create({data:{passengerId:paxId,driverId,category:'BIKE',status,pickupLabel:'Test pickup',dropoffLabel:'Test destination',pickupLatitude:33,pickupLongitude:73,dropoffLatitude:33.01,dropoffLongitude:73.01,distanceMeters:1000,durationSeconds:100,offeredFarePaise:100000n,suggestedFarePaise:100000n,acceptedFarePaise:100000n,commissionRateBps:700,acceptedAt:new Date(),...(status==='COMPLETED'?{completedAt:new Date()}:{})}});}
it('reveals vehicle details only to the accepted passenger without identity documents',async()=>{
 const r=await ride();const own=await request(app).get(`/v1/rides/${r.id}/driver`).set('Authorization',`Bearer ${paxToken}`);expect(own.status).toBe(200);expect(own.body.vehicle.plateNumber).toBe('TEST-123');expect(JSON.stringify(own.body)).not.toContain('PRIVATE-CNIC');
 expect((await request(app).get(`/v1/rides/${r.id}/driver`).set('Authorization',`Bearer ${otherToken}`)).status).toBe(404);
});
it('accepts one completed ride rating from its passenger, displays it to driver and admin, and rejects early or foreign ratings',async()=>{
 const r=await ride('STARTED');const post=(token:string,score=5)=>request(app).post(`/v1/rides/${r.id}/rating`).set('Authorization',`Bearer ${token}`).send({score,comment:'Good journey'});
 expect((await post(paxToken)).status).toBe(403);await finance.settleCompletedRide(r.id,driverId);
 expect((await post(otherToken)).status).toBe(403);expect((await post(paxToken)).status).toBe(200);expect((await post(paxToken)).status).toBe(200);expect((await post(paxToken,4)).status).toBe(409);expect(await fixture.db.rating.count()).toBe(1);
 const overview=await request(app).get('/v1/account/overview').set('Authorization',`Bearer ${driverToken}`);expect(overview.body.rating).toBe(5);expect(overview.body.wallet.balancePaise).toBe('93000');
 expect((await request(app).get('/v1/admin/ratings').set('Authorization',`Bearer ${adminToken}`)).body.items[0].score).toBe(5);
 expect((await request(app).get('/v1/admin/ratings').set('Authorization',`Bearer ${driverToken}`)).status).toBe(403);
 expect((await request(app).get('/v1/notifications').set('Authorization',`Bearer ${paxToken}`)).body.items.some((n:{kind:string})=>n.kind==='RIDE_COMPLETED')).toBe(true);
});
it('allows either participant to cancel an ongoing ride with a reason and prevents outsiders from cancelling',async()=>{
 const r=await ride('STARTED');const post=(token:string)=>request(app).post(`/v1/rides/${r.id}/cancel`).set('Authorization',`Bearer ${token}`).send({reason:'Plans changed'});
 expect((await post(otherToken)).status).toBe(403);expect((await post(paxToken)).status).toBe(200);expect((await post(driverToken)).status).toBe(200);
 expect((await finance.overview(driverId)).balancePaise).toBe(100000n);expect((await fixture.db.ride.findUniqueOrThrow({where:{id:r.id}})).status).toBe('CANCELLED');
});
it('paginates private travel history and returns only the current user profile',async()=>{
 await ride('COMPLETED');await ride('COMPLETED');const first=await request(app).get('/v1/rides?limit=1').set('Authorization',`Bearer ${paxToken}`);expect(first.body.items).toHaveLength(1);expect(first.body.nextCursor).toBeTruthy();
 const second=await request(app).get(`/v1/rides?limit=1&cursor=${first.body.nextCursor}`).set('Authorization',`Bearer ${paxToken}`);expect(second.body.items[0].id).not.toBe(first.body.items[0].id);
 expect((await request(app).get('/v1/rides').set('Authorization',`Bearer ${otherToken}`)).body.items).toHaveLength(0);
 const own=await request(app).get('/v1/account/overview').set('Authorization',`Bearer ${paxToken}`);expect(own.body.user.id).toBe(paxId);expect(own.body.rides[0].count).toBe(2);
});
