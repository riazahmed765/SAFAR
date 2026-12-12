import {beforeAll,beforeEach,afterAll,describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import request from 'supertest';
import pino from 'pino';
import {reportDefinitions} from '@safar/shared';
import {createTestDatabase,testConfig,TestRateLimiter} from './helpers.js';
import {ReportService,reportDateRange,reportQuerySchema} from '../src/report-service.js';
import {FinanceService} from '../src/finance-service.js';
import {AuthService} from '../src/auth-service.js';
import {MockOtpProvider} from '../src/otp-provider.js';
import {createApp} from '../src/app.js';
let fixture:Awaited<ReturnType<typeof createTestDatabase>>,reports:ReportService,finance:FinanceService,auth:AuthService,adminId:string,driverId:string,passengerId:string;
beforeAll(async()=>{fixture=await createTestDatabase();});afterAll(async()=>{await fixture?.close();});
beforeEach(async()=>{
 await fixture.db.$executeRawUnsafe('TRUNCATE users,ledger_journals,commission_policies,otp_challenges CASCADE');await fixture.db.$executeRawUnsafe('TRUNCATE wallets CASCADE');
 adminId=(await fixture.db.user.create({data:{phone:'+923000000061',roles:['ADMIN'],fullName:'Report Admin'}})).id;
 driverId=(await fixture.db.user.create({data:{phone:'+923000000062',roles:['DRIVER'],fullName:'Report Driver',driver:{create:{status:'VERIFIED',cnicEncrypted:'SECRET-CNIC-NEVER-EXPORT',licenseEncrypted:'SECRET-LICENSE-NEVER-EXPORT'}}}})).id;
 passengerId=(await fixture.db.user.create({data:{phone:'+923000000063',roles:['PASSENGER'],fullName:'Report Passenger'}})).id;
 const config=testConfig(fixture.url);reports=new ReportService(fixture.db);finance=new FinanceService(fixture.db,config);auth=new AuthService(fixture.db,config,new TestRateLimiter(),new MockOtpProvider());
 await finance.bankDeposit(adminId,driverId,{amountPaise:'500000',reference:'BANK-REPORT-5000',reason:'Synthetic report fixture',idempotencyKey:randomUUID()});
 const entry=(await finance.transactions(driverId,{limit:10})).items[0];await finance.correctCredit(adminId,driverId,entry.id,{correctedAmountPaise:'100000',expectedAmountPaise:'500000',reason:'Correct fixture to 1000',idempotencyKey:randomUUID()});
});
describe('admin reports',()=>{
 it('includes reversals in an exact opening/closing wallet statement',async()=>{
  const report=await reports.generate(adminId,{kind:'wallet-statement',driverId});
  expect(report.rows).toHaveLength(2);expect(Object.fromEntries(report.totals.map(t=>[t.label,t.value]))).toMatchObject({'Opening balance':'PKR 0.00','Credits':'PKR 5,000.00','Debits':'PKR 4,000.00','Closing balance':'PKR 1,000.00'});
  expect(report.rows[1].reference).toContain('Original entry');
  const tomorrow=new Date(Date.now()+86400000).toLocaleDateString('en-CA',{timeZone:'Asia/Karachi'});
  const empty=await reports.generate(adminId,{kind:'wallet-statement',driverId,from:tomorrow,to:tomorrow});
  expect(empty.rows).toHaveLength(0);expect(empty.totals.find(t=>t.label==='Opening balance')?.value).toBe('PKR 1,000.00');expect(empty.totals.find(t=>t.label==='Closing balance')?.value).toBe('PKR 1,000.00');
 });
 it('validates filters and uses inclusive Pakistan calendar days with an exclusive UTC end',()=>{
  const range=reportDateRange('2026-11-27','2026-11-27');expect(range.gte?.toISOString()).toBe('2026-11-26T19:00:00.000Z');expect(range.lt?.toISOString()).toBe('2026-11-27T19:00:00.000Z');
  expect(()=>reportQuerySchema.parse({kind:'rides',from:'2026-02-30'})).toThrow();expect(()=>reportQuerySchema.parse({kind:'rides',from:'2026-11-28',to:'2026-11-27'})).toThrow();expect(()=>reportQuerySchema.parse({kind:'wallet-statement'})).toThrow();expect(()=>reportQuerySchema.parse({kind:'accounts',status:'VERIFIED'})).toThrow();expect(()=>reportQuerySchema.parse({kind:'wallets',from:'2026-11-27'})).toThrow();
 });
 it('reports the effective corrected bank credit and separates commission from fare income',async()=>{
  const topups=await reports.generate(adminId,{kind:'top-ups'});expect(topups.rows[0]).toMatchObject({amount:'PKR 5,000.00',effective:'PKR 1,000.00',reference:'BANK_TRANSFER:BANK-REPORT-5000'});
  const ride=await fixture.db.ride.create({data:{passengerId,driverId,category:'BIKE',status:'COMPLETED',pickupLabel:'Test pickup',dropoffLabel:'Test destination',pickupLatitude:33,pickupLongitude:73,dropoffLatitude:33.01,dropoffLongitude:73.01,distanceMeters:1000,durationSeconds:100,suggestedFarePaise:100000n,offeredFarePaise:100000n,acceptedFarePaise:100000n,commissionRateBps:700,acceptedAt:new Date(),completedAt:new Date()}});await finance.settleCompletedRide(ride.id);
  const wallets=await reports.generate(adminId,{kind:'wallets'});expect(wallets.rows[0]).toMatchObject({balance:'PKR 930.00',income:'PKR 1,000.00',commission:'PKR 70.00',net:'PKR 930.00',completed:'1'});
  const fees=await reports.generate(adminId,{kind:'commissions',driverId});expect(fees.rows[0]).toMatchObject({commission:'PKR 70.00',fare:'PKR 1,000.00',rate:'7.00%'});
 });
 it('generates every supported report, audits access and omits private identity and payout fields',async()=>{
  await finance.createWithdrawal(driverId,{provider:'BANK_TRANSFER',amountPaise:'10000',account:{holder:'Synthetic Person',account:'PRIVATE-BANK-ACCOUNT',bank:'Test bank'},idempotencyKey:randomUUID()});
  for(const kind of Object.keys(reportDefinitions)){
   const report=await reports.generate(adminId,{kind,...(kind==='wallet-statement'?{driverId}:{})});
   expect(report.columns.length).toBeGreaterThan(0);expect(report.timezone).toBe('Asia/Karachi');const encoded=JSON.stringify(report);expect(encoded).not.toContain('SECRET-CNIC');expect(encoded).not.toContain('SECRET-LICENSE');expect(encoded).not.toContain('PRIVATE-BANK-ACCOUNT');expect(encoded).not.toContain('payoutAccountEncrypted');
  }
  expect(await fixture.db.auditLog.count({where:{action:'REPORT_GENERATED'}})).toBe(Object.keys(reportDefinitions).length);
 });
 it('exports all matching accounts beyond a screen page and respects status and driver filters',async()=>{
  await fixture.db.user.createMany({data:Array.from({length:120},(_,i)=>({phone:`+9231${String(i).padStart(8,'0')}`,roles:['PASSENGER' as const],fullName:`Report account ${i}`}))});
  const accounts=await reports.generate(adminId,{kind:'accounts'});expect(accounts.rows).toHaveLength(123);
  const other=(await fixture.db.user.create({data:{phone:'+923000000069',roles:['DRIVER'],fullName:'Pending other driver',driver:{create:{status:'PENDING'}}}})).id;
  const selected=await reports.generate(adminId,{kind:'driver-status',driverId:other,status:'PENDING'});expect(selected.rows).toHaveLength(1);expect(selected.rows[0].name).toBe('Pending other driver');
  const empty=await reports.generate(adminId,{kind:'driver-status',driverId:other,status:'VERIFIED'});expect(empty.rows).toHaveLength(0);
 });
 it('requires admin authorization and rejects malformed report requests over HTTP',async()=>{
  const app=createApp(auth,pino({level:'silent'}),async()=> 'PONG');
  async function login(phone:string,role:'ADMIN'|'PASSENGER'){const c=await auth.requestOtp({phone,role,client:'NATIVE',locale:'en'},'test');return auth.verifyOtp(c.challengeId,c.developmentCode!,'test');}
  const passenger=await login('+923000000063','PASSENGER'),admin=await login('+923000000061','ADMIN');
  expect((await request(app).get('/v1/admin/reports?kind=accounts')).status).toBe(401);
  expect((await request(app).get('/v1/admin/reports?kind=accounts').set('Authorization',`Bearer ${passenger.accessToken}`)).status).toBe(403);
  expect((await request(app).get('/v1/admin/reports?kind=unknown').set('Authorization',`Bearer ${admin.accessToken}`)).status).toBe(400);
  const report=await request(app).get('/v1/admin/reports?kind=accounts').set('Authorization',`Bearer ${admin.accessToken}`);expect(report.status).toBe(200);expect(report.body.rows).toHaveLength(3);expect(report.headers['cache-control']).toBe('no-store');
 });
});
