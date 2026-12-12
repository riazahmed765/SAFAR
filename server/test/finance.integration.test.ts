import {beforeAll,beforeEach,afterAll,describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import request from 'supertest';
import pino from 'pino';
import {createTestDatabase,testConfig,TestRateLimiter} from './helpers.js';
import {FinanceService} from '../src/finance-service.js';
import {commissionPaise} from '../src/ledger.js';
import {AuthService} from '../src/auth-service.js';
import {MockOtpProvider} from '../src/otp-provider.js';
import {createApp} from '../src/app.js';
import {pkrToPaise,displayPkr} from '@safar/shared';
import {EasypaisaAdapter,JazzCashAdapter,BankTransferAdapter} from '../src/payments.js';
import {registerPush,deliverPushBatch} from '../src/wallet-notifications.js';
let fixture:Awaited<ReturnType<typeof createTestDatabase>>,finance:FinanceService,auth:AuthService,adminId:string,driverId:string,passengerId:string;
beforeAll(async()=>{fixture=await createTestDatabase();});afterAll(async()=>{await fixture?.close();});
beforeEach(async()=>{
 await fixture.db.$executeRawUnsafe('TRUNCATE users,otp_challenges,ledger_journals,commission_policies CASCADE');
 // System wallets survive the user truncate, so clear them only in this isolated test database.
 await fixture.db.$executeRawUnsafe('TRUNCATE wallets CASCADE');
 adminId=(await fixture.db.user.create({data:{phone:'+923000000031',roles:['ADMIN'],fullName:'Finance Admin'}})).id;
 driverId=(await fixture.db.user.create({data:{phone:'+923000000032',roles:['DRIVER'],fullName:'Finance Driver',driver:{create:{status:'VERIFIED'}}}})).id;
 passengerId=(await fixture.db.user.create({data:{phone:'+923000000033',roles:['PASSENGER'],fullName:'Finance Passenger'}})).id;
 finance=new FinanceService(fixture.db,testConfig(fixture.url));auth=new AuthService(fixture.db,testConfig(fixture.url),new TestRateLimiter(),new MockOtpProvider());
});
const key=()=>randomUUID();
const account={holder:'TEST DRIVER',account:'TEST-ACCOUNT-0001',bank:'Development bank'};
async function credit(amountPaise='100000'){return finance.adjustment(adminId,driverId,{amountPaise,direction:'CREDIT',reason:'Development finance fixture',idempotencyKey:key()});}
async function ride(method:'CASH'|'WALLET'='CASH',rate=700){return fixture.db.ride.create({data:{passengerId,driverId,category:'MINI',status:'COMPLETED',pickupLabel:'Test A',dropoffLabel:'Test B',pickupLatitude:33,pickupLongitude:73,dropoffLatitude:34,dropoffLongitude:74,distanceMeters:1000,durationSeconds:100,suggestedFarePaise:100000n,offeredFarePaise:100000n,acceptedFarePaise:100000n,commissionRateBps:rate,acceptedAt:new Date(),completedAt:new Date(),paymentMethod:method}});}
describe('wallet, commission and payment ledger',()=>{
 it('corrects an added 5000 to 1000 with immutable linked history and an idempotent retry',async()=>{
  await credit('500000');const original=(await finance.transactions(driverId,{limit:10})).items[0];
  const input={correctedAmountPaise:'100000',expectedAmountPaise:'500000',reason:'Deposit was entered as 5000 instead of 1000',idempotencyKey:key()};
  await finance.correctCredit(adminId,driverId,original.id,input);await finance.correctCredit(adminId,driverId,original.id,input);
  const wallet=await finance.overview(driverId);expect(wallet.balancePaise).toBe(100000n);expect(wallet.rechargeBasePaise).toBe(100000n);
  expect((await fixture.db.walletTransaction.findUniqueOrThrow({where:{id:original.id}})).amountPaise).toBe(500000n);
  const list=await finance.transactions(driverId,{limit:10});const source=list.items.find(e=>e.id===original.id)!;
  expect(source.effectiveAmountPaise).toBe(100000n);expect(source.creditCorrections).toHaveLength(1);expect(list.items[0].canCorrect).toBe(false);
  expect((await finance.notifications(driverId,{limit:10})).items.filter(n=>n.kind==='WALLET_CORRECTED')).toHaveLength(1);
  expect(await fixture.db.auditLog.count({where:{action:'WALLET_CREDIT_CORRECTED'}})).toBe(1);
  expect((await fixture.db.wallet.aggregate({_sum:{balancePaise:true}}))._sum.balancePaise).toBe(0n);
 });
 it('fully reverses a credit once, can restore its corrected amount, and rejects stale submissions',async()=>{
  await credit('500000');const original=(await finance.transactions(driverId,{limit:10})).items[0];
  const input={correctedAmountPaise:'0',expectedAmountPaise:'500000',reason:'Accidental duplicate credit',idempotencyKey:key()};
  await finance.correctCredit(adminId,driverId,original.id,input);expect((await finance.overview(driverId)).balancePaise).toBe(0n);
  await expect(finance.correctCredit(adminId,driverId,original.id,{...input,idempotencyKey:key()})).rejects.toMatchObject({code:'STALE_CREDIT'});
  await finance.correctCredit(adminId,driverId,original.id,{correctedAmountPaise:'100000',expectedAmountPaise:'0',reason:'Restore verified correct deposit',idempotencyKey:key()});
  expect((await finance.overview(driverId)).balancePaise).toBe(100000n);
  const correction=await fixture.db.walletCreditCorrection.findFirstOrThrow();await expect(fixture.db.walletCreditCorrection.delete({where:{id:correction.id}})).rejects.toThrow();
 });
 it('refuses corrections using another driver, a correction posting, or reserved/spent balance',async()=>{
  await credit('500000');const original=(await finance.transactions(driverId,{limit:10})).items[0],input={correctedAmountPaise:'100000',expectedAmountPaise:'500000',reason:'Mistaken amount',idempotencyKey:key()};
  await expect(finance.correctCredit(driverId,driverId,original.id,input)).rejects.toMatchObject({code:'SELF_REVIEW'});
  await fixture.db.driverProfile.create({data:{userId:passengerId,status:'VERIFIED'}});
  await expect(finance.correctCredit(adminId,passengerId,original.id,input)).rejects.toMatchObject({code:'NOT_FOUND'});
  const withdrawal=await finance.createWithdrawal(driverId,{amountPaise:'490000',provider:'MOCK',account,idempotencyKey:key()});
  await expect(finance.correctCredit(adminId,driverId,original.id,input)).rejects.toMatchObject({code:'INSUFFICIENT_BALANCE'});
  expect(await fixture.db.walletCreditCorrection.count()).toBe(0);
  await finance.reviewWithdrawal(adminId,withdrawal.id,{decision:'REJECT',reason:'Release pending hold'});
  await finance.correctCredit(adminId,driverId,original.id,input);
  const correctionEntry=(await finance.transactions(driverId,{limit:10})).items[0];
  // This particular correction is a debit, so it is never itself a credit source.
  await expect(finance.correctCredit(adminId,driverId,correctionEntry.id,{...input,idempotencyKey:key()})).rejects.toMatchObject({code:'NOT_FOUND'});
 });
 it('serializes racing corrections and preserves commission consumption when correcting recharge amounts',async()=>{
  await credit('500000');const original=(await finance.transactions(driverId,{limit:10})).items[0];
  const results=await Promise.allSettled(['100000','200000'].map(amount=>finance.correctCredit(adminId,driverId,original.id,{correctedAmountPaise:amount,expectedAmountPaise:'500000',reason:'Concurrent correction attempt',idempotencyKey:key()})));
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect(await fixture.db.walletCreditCorrection.count()).toBe(1);
  const wallet=await finance.overview(driverId);const completed=await ride('CASH',7000);await finance.settleCompletedRide(completed.id);
  const before=await finance.overview(driverId);expect(before.rechargeUsedPaise).toBe(70000n);
  await finance.correctCredit(adminId,driverId,original.id,{correctedAmountPaise:'80000',expectedAmountPaise:wallet.balancePaise.toString(),reason:'Verified lower original deposit',idempotencyKey:key()});
  const after=await finance.overview(driverId);expect(after.rechargeUsedPaise).toBe(70000n);expect(after.rechargeBasePaise).toBe(80000n);
  expect((await finance.notifications(driverId,{limit:20})).items.filter(n=>n.kind==='RECHARGE_80')).toHaveLength(1);
 });
 it('notifies a verified deposit once and rejects a reused bank reference',async()=>{
  const input={amountPaise:'100000',reference:'BANK-DEPOSIT-1000',reason:'Verified against bank statement',idempotencyKey:key()};
  await finance.bankDeposit(adminId,driverId,input);await finance.bankDeposit(adminId,driverId,input);
  expect((await finance.overview(driverId)).balancePaise).toBe(100000n);
  expect((await finance.notifications(driverId,{limit:20})).items).toHaveLength(1);
  await expect(finance.bankDeposit(adminId,driverId,{...input,reference:'bank-deposit-1000',idempotencyKey:key()})).rejects.toMatchObject({code:'DUPLICATE_BANK_REFERENCE'});
  await expect(finance.bankDeposit(driverId,driverId,{...input,reference:'SELF-REVIEW'})).rejects.toMatchObject({code:'SELF_REVIEW'});
 });
 it('credits screenshot requests only once and sends the approval notification',async()=>{
  const proof=await fixture.db.document.create({data:{ownerId:driverId,kind:'BANK_PROOF',objectKey:`proof/${key()}`,contentType:'image/jpeg',sizeBytes:200,uploadedAt:new Date()}});
  const topup=await finance.createTopUp(driverId,{amountPaise:'100000',provider:'BANK_TRANSFER',proofId:proof.id,idempotencyKey:key()});
  expect((await finance.notifications(driverId,{limit:10})).items).toHaveLength(0);
  await finance.reviewTopUp(adminId,topup.id,{decision:'APPROVE',reason:'Receipt and bank statement checked',reference:'BANK-APPROVED-1000'});
  expect((await finance.notifications(driverId,{limit:10})).items[0].kind).toBe('WALLET_CREDIT');
  await expect(finance.reviewTopUp(adminId,topup.id,{decision:'APPROVE',reason:'Retry',reference:'BANK-APPROVED-1000'})).rejects.toThrow();
  await expect(finance.bankDeposit(adminId,driverId,{amountPaise:'100000',reference:'BANK-APPROVED-1000',reason:'Duplicate deposit',idempotencyKey:key()})).rejects.toMatchObject({code:'DUPLICATE_BANK_REFERENCE'});
 });
 it('sends exactly one 80% and 90% reminder per recharge and resets after new funds',async()=>{
  await credit('100000');
  const first=await ride('CASH',7900);await finance.settleCompletedRide(first.id);
  expect((await finance.notifications(driverId,{limit:20})).items.filter(n=>n.kind!=='RIDE_COMPLETED').map(n=>n.kind)).toEqual(['WALLET_CREDIT']);
  const second=await ride('CASH',100);await finance.settleCompletedRide(second.id);await finance.settleCompletedRide(second.id);
  expect((await finance.notifications(driverId,{limit:20})).items.filter(n=>n.kind==='RECHARGE_80')).toHaveLength(1);
  const third=await ride('CASH',1000);await finance.settleCompletedRide(third.id);await finance.settleCompletedRide(third.id);
  const notices=await finance.notifications(driverId,{limit:20});expect(notices.items.filter(n=>n.kind==='RECHARGE_90')).toHaveLength(1);
  await finance.readNotification(driverId,notices.items[0].id);expect((await finance.notifications(driverId,{limit:20})).unread).toBe(notices.unread-1);
  await credit('90000');expect((await finance.overview(driverId)).rechargeUsedPaise).toBe(0n);
  const fourth=await ride('CASH',9000);await finance.settleCompletedRide(fourth.id);
  const after=await finance.notifications(driverId,{limit:20});expect(after.items.filter(n=>n.kind==='RECHARGE_80')).toHaveLength(2);expect(after.items.filter(n=>n.kind==='RECHARGE_90')).toHaveLength(2);
 });
 it('keeps notifications private and reports all driver ride totals from stored rides',async()=>{
  await credit();const completed=await ride();await finance.settleCompletedRide(completed.id);
  const cancelled=await ride();await fixture.db.ride.update({where:{id:cancelled.id},data:{status:'CANCELLED',completedAt:null,cancelledAt:new Date()}});
  const summary=(await finance.drivers({limit:10})).items.find(d=>d.userId===driverId)!;
  expect(summary.completedRides).toBe(1);expect(summary.cancelledRides).toBe(1);expect(summary.commissionPaidPaise).toBe(7000n);expect(summary.incomePaise).toBe(100000n);
  const other=(await fixture.db.user.create({data:{phone:'+923000000039',roles:['DRIVER'],driver:{create:{}}}})).id;
  const n=(await finance.notifications(driverId,{limit:10})).items[0];await finance.readNotification(other,n.id);
  expect((await fixture.db.walletNotification.findUniqueOrThrow({where:{id:n.id}})).readAt).toBeNull();
 });
 it('queues encrypted push tokens, checks Expo receipts and stops sending after logout',async()=>{
  const tokens=await auth.requestOtp({phone:'+923000000032',role:'DRIVER',client:'NATIVE',locale:'en'},'test');const login=await auth.verifyOtp(tokens.challengeId,tokens.developmentCode!,'test');const identity=await auth.authenticate(login.accessToken);
  await registerPush(fixture.db,finance.config,identity.session.id,{token:'ExpoPushToken[synthetic_driver_token_123]'});
  await credit();const device=await fixture.db.pushDevice.findFirstOrThrow();expect(device.tokenEncrypted).not.toContain('synthetic_driver_token');
  let sends=0;const send=(async()=>{sends++;return new Response(JSON.stringify({data:{status:'ok',id:'synthetic-ticket'}}),{status:200});}) as typeof fetch;
  await deliverPushBatch(fixture.db,finance.config,send);expect(sends).toBe(1);
  const job=await fixture.db.pushDelivery.findFirstOrThrow();expect(job.status).toBe('RECEIPT');
  await fixture.db.pushDelivery.update({where:{id:job.id},data:{nextAttemptAt:new Date(0)}});
  await deliverPushBatch(fixture.db,finance.config,(async()=>new Response(JSON.stringify({data:{'synthetic-ticket':{status:'ok'}}}))) as typeof fetch);
  expect((await fixture.db.pushDelivery.findFirstOrThrow()).status).toBe('DELIVERED');
  await credit();await fixture.db.authSession.update({where:{id:identity.session.id},data:{revokedAt:new Date()}});
  await deliverPushBatch(fixture.db,finance.config,send);expect(sends).toBe(1);
 });
 it('completes an assigned started ride atomically and refuses another driver',async()=>{
  await credit();const r=await ride();await fixture.db.ride.update({where:{id:r.id},data:{status:'STARTED',completedAt:null}});
  await expect(finance.settleCompletedRide(r.id,passengerId)).rejects.toMatchObject({code:'FORBIDDEN'});
  expect((await finance.overview(driverId)).balancePaise).toBe(100000n);
  await finance.settleCompletedRide(r.id,driverId);await finance.settleCompletedRide(r.id,driverId);
  expect((await fixture.db.ride.findUniqueOrThrow({where:{id:r.id}})).status).toBe('COMPLETED');expect((await finance.overview(driverId)).balancePaise).toBe(93000n);
 });
 it('runs a cash ride through authenticated HTTP, snapshots commission, and counts cancellations without charging them',async()=>{
  await credit();await fixture.db.vehicle.create({data:{driverId:(await fixture.db.driverProfile.findUniqueOrThrow({where:{userId:driverId}})).id,category:'BIKE',make:'Test',model:'Bike',color:'Black',plateNumber:'TEST-RIDE-001'}});
  async function login(phone:string,role:'DRIVER'|'PASSENGER'){const o=await auth.requestOtp({phone,role,client:'NATIVE',locale:'en'},'test');return auth.verifyOtp(o.challengeId,o.developmentCode!,'test');}
  const app=createApp(auth,pino({level:'silent'}),async()=> 'PONG'),driver=await login('+923000000032','DRIVER'),passenger=await login('+923000000033','PASSENGER');
  const post=(path:string,token:string,body:object={})=>request(app).post(`/v1/rides${path}`).set('Authorization',`Bearer ${token}`).send(body);
  expect((await post('/presence',driver.accessToken,{isOnline:true,latitude:33,longitude:73})).status).toBe(200);
  const input={pickupLabel:'Test pickup',dropoffLabel:'Test destination',pickupLatitude:33,pickupLongitude:73,dropoffLatitude:33.01,dropoffLongitude:73.01,category:'BIKE',farePaise:'100000'};
  const created=await post('',passenger.accessToken,input);expect(created.status).toBe(201);const id=created.body.id;
  expect((await post(`/${id}/accept`,passenger.accessToken)).status).toBe(403);
  expect((await post(`/${id}/accept`,driver.accessToken)).status).toBe(200);
  expect((await post(`/${id}/complete`,driver.accessToken)).status).toBe(409);
  const policy=await finance.settings();await finance.updateSettings(adminId,{rideRateBps:900,packageRateBps:700,minimumBalancePaise:'10000',reason:'New rate after acceptance',expectedUpdatedAt:policy.updatedAt.toISOString()});
  expect((await post(`/${id}/arrive`,driver.accessToken)).status).toBe(200);expect((await post(`/${id}/start`,driver.accessToken)).status).toBe(200);
  expect((await post(`/${id}/complete`,driver.accessToken)).body.commissionPaise).toBe('7000');expect((await post(`/${id}/complete`,driver.accessToken)).body.commissionPaise).toBe('7000');
  const cancelled=await post('',passenger.accessToken,input);expect(cancelled.status).toBe(201);
  await post(`/${cancelled.body.id}/accept`,driver.accessToken);expect((await post(`/${cancelled.body.id}/cancel`,passenger.accessToken,{reason:'Plans changed'})).status).toBe(200);
  const summary=(await finance.drivers({limit:10})).items[0];expect(summary.completedRides).toBe(1);expect(summary.cancelledRides).toBe(1);expect(summary.commissionPaidPaise).toBe(7000n);expect((await finance.overview(driverId)).balancePaise).toBe(93000n);
 });
 it('uses exact paisa arithmetic and rounds commission half up',()=>{
  expect(pkrToPaise('100.05')).toBe('10005');expect(displayPkr('10005')).toBe('PKR 100.05');expect(()=>pkrToPaise('1.001')).toThrow();expect(()=>pkrToPaise('1e6')).toThrow();
  expect(commissionPaise(100000n,700)).toBe(7000n);expect(commissionPaise(1n,5000)).toBe(1n);expect(commissionPaise(100000000000000000n,700)).toBe(7000000000000000n);expect(()=>commissionPaise(100n,10001)).toThrow();
 });
 it('posts balanced entries, preserves balances and makes repeated adjustments idempotent',async()=>{
  const input={amountPaise:'50000',direction:'CREDIT',reason:'Approved adjustment',idempotencyKey:key()};await finance.adjustment(adminId,driverId,input);await finance.adjustment(adminId,driverId,input);
  const wallet=await finance.overview(driverId);expect(wallet.balancePaise).toBe(50000n);expect(await fixture.db.walletTransaction.count()).toBe(2);
  expect((await fixture.db.wallet.aggregate({_sum:{balancePaise:true}}))._sum.balancePaise).toBe(0n);
  await expect(finance.adjustment(adminId,driverId,{...input,amountPaise:'60000'})).rejects.toMatchObject({code:'IDEMPOTENCY_CONFLICT'});
  expect(await fixture.db.auditLog.count({where:{action:'WALLET_ADJUSTMENT'}})).toBe(1);
 });
 it('rejects a cached balance edit, unbalanced journal and history mutation at the database boundary',async()=>{
  const wallet=await finance.driverWallet(driverId);await expect(fixture.db.wallet.update({where:{id:wallet.id},data:{balancePaise:100n}})).rejects.toThrow();
  await expect(fixture.db.ledgerJournal.create({data:{idempotencyKey:key(),requestHash:'a'.repeat(64),reference:'Unbalanced attempt'}})).rejects.toThrow();
  await credit();const entry=await fixture.db.walletTransaction.findFirstOrThrow();await expect(fixture.db.walletTransaction.delete({where:{id:entry.id}})).rejects.toThrow();
 });
 it('verifies mock signatures and credits exactly once even when notifications race',async()=>{
  const t=await finance.createTopUp(driverId,{amountPaise:'45000',provider:'MOCK',idempotencyKey:key()});const body=Buffer.from(JSON.stringify({topUpId:t.id,reference:t.providerReference,amountPaise:'45000',status:'SUCCEEDED'}));
  await expect(finance.webhook(body,'0'.repeat(64))).rejects.toMatchObject({code:'INVALID_SIGNATURE'});
  const signature=finance.mock.sign(body);await Promise.all([finance.webhook(body,signature),finance.webhook(body,signature)]);
  expect((await finance.overview(driverId)).balancePaise).toBe(45000n);expect(await fixture.db.ledgerJournal.count()).toBe(1);
  const changed=Buffer.from(JSON.stringify({topUpId:t.id,reference:t.providerReference,amountPaise:'99999',status:'SUCCEEDED'}));await expect(finance.webhook(changed,finance.mock.sign(changed))).rejects.toMatchObject({code:'PAYMENT_MISMATCH'});
 });
 it('rejects missing bank proof and prevents using another driver document',async()=>{
  await expect(finance.createTopUp(driverId,{amountPaise:'10000',provider:'BANK_TRANSFER',idempotencyKey:key()})).rejects.toMatchObject({code:'PROOF_REQUIRED'});
  const proof=await fixture.db.document.create({data:{ownerId:passengerId,kind:'BANK_PROOF',objectKey:`proof/${key()}`,contentType:'image/jpeg',sizeBytes:200,uploadedAt:new Date()}});
  await expect(finance.createTopUp(driverId,{amountPaise:'10000',provider:'BANK_TRANSFER',proofId:proof.id,idempotencyKey:key()})).rejects.toMatchObject({code:'PROOF_REQUIRED'});
 });
 it('reviews bank topups with a reference and rejects duplicate references without crediting',async()=>{
  const proof=await fixture.db.document.create({data:{ownerId:driverId,kind:'BANK_PROOF',objectKey:`proof/${key()}`,contentType:'image/jpeg',sizeBytes:200,uploadedAt:new Date()}});
  const first=await finance.createTopUp(driverId,{amountPaise:'10000',provider:'BANK_TRANSFER',proofId:proof.id,idempotencyKey:key()});
  await expect(finance.reviewTopUp(adminId,first.id,{decision:'APPROVE',reason:'Proof checked'})).rejects.toMatchObject({code:'REFERENCE_REQUIRED'});
  await finance.reviewTopUp(adminId,first.id,{decision:'APPROVE',reason:'Proof checked',reference:'BANK-001'});
  const second=await finance.createTopUp(driverId,{amountPaise:'10000',provider:'BANK_TRANSFER',proofId:proof.id,idempotencyKey:key()});
  await expect(finance.reviewTopUp(adminId,second.id,{decision:'APPROVE',reason:'Proof checked',reference:'BANK-001'})).rejects.toThrow();
  expect((await finance.overview(driverId)).balancePaise).toBe(10000n);
 });
 it('reserves withdrawals and prevents concurrent overspending; rejection releases the hold',async()=>{
  await credit('100000');const results=await Promise.allSettled([finance.createWithdrawal(driverId,{provider:'MOCK',amountPaise:'70000',account,idempotencyKey:key()}),finance.createWithdrawal(driverId,{provider:'MOCK',amountPaise:'70000',account,idempotencyKey:key()})]);
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);const w=(results.find(r=>r.status==='fulfilled') as PromiseFulfilledResult<{id:string}>).value;
  expect((await finance.overview(driverId)).availablePaise).toBe(30000n);
  await expect(finance.adjustment(adminId,driverId,{direction:'DEBIT',amountPaise:'40000',reason:'Debit attempt',idempotencyKey:key()})).rejects.toMatchObject({code:'INSUFFICIENT_BALANCE'});
  await finance.reviewWithdrawal(adminId,w.id,{decision:'REJECT',reason:'Account information is incomplete'});expect((await finance.overview(driverId)).availablePaise).toBe(100000n);
 });
 it('requires approval before a bank withdrawal can be marked paid, records one debit and the payout reference',async()=>{
  await credit();const w=await finance.createWithdrawal(driverId,{provider:'BANK_TRANSFER',amountPaise:'20000',account,idempotencyKey:key()});
  await expect(finance.reviewWithdrawal(adminId,w.id,{decision:'PAID',reason:'Paid by operator',reference:'PAYOUT-1'})).rejects.toMatchObject({status:409});
  await finance.reviewWithdrawal(adminId,w.id,{decision:'APPROVE',reason:'Account reviewed'});expect((await finance.overview(driverId)).balancePaise).toBe(100000n);
  await finance.reviewWithdrawal(adminId,w.id,{decision:'PAID',reason:'Paid by operator',reference:'PAYOUT-1'});expect((await finance.overview(driverId)).balancePaise).toBe(80000n);
  await expect(finance.reviewWithdrawal(adminId,w.id,{decision:'PAID',reason:'Retry',reference:'PAYOUT-1'})).rejects.toMatchObject({status:409});
  const stored=await fixture.db.withdrawal.findUniqueOrThrow({where:{id:w.id}});expect(stored.payoutAccountEncrypted).not.toContain(account.account);expect(stored.providerReference).toBe('BANK_TRANSFER:PAYOUT-1');
 });
 it('changes global and driver rates with history and keeps the accepted ride snapshot',async()=>{
  const completed=await ride();const p=await finance.settings();await finance.updateSettings(adminId,{rideRateBps:900,packageRateBps:800,minimumBalancePaise:'20000',reason:'New default rates',expectedUpdatedAt:p.updatedAt.toISOString()});
  await finance.updateDriverRate(adminId,driverId,{rateBps:500,expectedOverrideBps:null,reason:'Driver agreement'});expect((await finance.overview(driverId)).commissionRateBps).toBe(500);
  await finance.updateDriverRate(adminId,driverId,{rateBps:null,expectedOverrideBps:500,reason:'Return to default'});expect((await finance.overview(driverId)).commissionRateBps).toBe(900);
  expect((await fixture.db.ride.findUniqueOrThrow({where:{id:completed.id}})).commissionRateBps).toBe(700);expect((await finance.rateHistory({limit:25})).items).toHaveLength(4);
  await expect(finance.updateSettings(adminId,{rideRateBps:100,packageRateBps:100,minimumBalancePaise:'0',reason:'Stale change',expectedUpdatedAt:p.updatedAt.toISOString()})).rejects.toMatchObject({code:'STALE_SETTINGS'});
 });
 it('settles cash commission from wallet once, permits recorded commission debt and blocks eligibility',async()=>{
  await credit('1000');const r=await ride();await finance.settleCompletedRide(r.id);await finance.settleCompletedRide(r.id);
  const overview=await finance.overview(driverId);expect(overview.balancePaise).toBe(-6000n);expect(overview.commissionPaidPaise).toBe(7000n);expect(overview.eligible).toBe(false);expect(overview.completedRides).toBe(1);
  expect((await fixture.db.wallet.aggregate({_sum:{balancePaise:true}}))._sum.balancePaise).toBe(0n);
 });
 it('settles wallet-paid fare into driver earnings minus commission, with balanced entries',async()=>{
  // Fund the synthetic passenger through the same ledger, using its temporary driver role.
  await fixture.db.driverProfile.create({data:{userId:passengerId,status:'VERIFIED'}});await finance.adjustment(adminId,passengerId,{amountPaise:'200000',direction:'CREDIT',reason:'Synthetic passenger fixture',idempotencyKey:key()});
  const r=await ride('WALLET');await finance.settleCompletedRide(r.id);
  expect((await finance.overview(driverId)).balancePaise).toBe(93000n);expect((await finance.overview(driverId)).commissionPaidPaise).toBe(7000n);
  expect((await fixture.db.wallet.findUniqueOrThrow({where:{userId:passengerId}})).balancePaise).toBe(100000n);
  expect((await fixture.db.wallet.aggregate({_sum:{balancePaise:true}}))._sum.balancePaise).toBe(0n);
 });
 it('records zero cash commission without inventing wallet movements and gates insufficient balance',async()=>{
  const r=await ride('CASH',0);await finance.settleCompletedRide(r.id);await finance.settleCompletedRide(r.id);
  expect(await fixture.db.walletTransaction.count()).toBe(0);expect((await finance.overview(driverId)).commissionPaidPaise).toBe(0n);
  await expect(finance.assertOnlineEligible(driverId)).rejects.toMatchObject({code:'DRIVER_NOT_ELIGIBLE'});await credit('10000');await expect(finance.assertOnlineEligible(driverId)).resolves.toMatchObject({eligible:true});
 });
 it('enforces RBAC, own-wallet access and signature validation through HTTP',async()=>{
  async function login(phone:string,role:'DRIVER'|'ADMIN'|'PASSENGER'){const o=await auth.requestOtp({phone,role,client:'NATIVE',locale:'en'},'test');return auth.verifyOtp(o.challengeId,o.developmentCode!,'test');}
  const app=createApp(auth,pino({level:'silent'}),async()=> 'PONG');const driver=await login('+923000000032','DRIVER'),admin=await login('+923000000031','ADMIN'),passenger=await login('+923000000033','PASSENGER');
  expect((await request(app).get('/v1/admin/finance/drivers').set('Authorization',`Bearer ${driver.accessToken}`)).status).toBe(403);
  expect((await request(app).get('/v1/driver/wallet').set('Authorization',`Bearer ${passenger.accessToken}`)).status).toBe(403);
  expect((await request(app).get('/v1/driver/wallet').set('Authorization',`Bearer ${driver.accessToken}`)).body.balancePaise).toBe('0');
  const adjusted=await request(app).post(`/v1/admin/finance/drivers/${driverId}/adjustments`).set('Authorization',`Bearer ${admin.accessToken}`).send({amountPaise:'10000',direction:'CREDIT',reason:'Admin test adjustment',idempotencyKey:key()});expect(adjusted.status).toBe(200);
  expect((await request(app).get('/v1/driver/wallet/transactions').set('Authorization',`Bearer ${driver.accessToken}`)).body.items).toHaveLength(1);
  expect((await request(app).post('/v1/payments/mock/webhook').set('X-Provider-Signature','fake').send({})).status).toBe(401);
 });
 it('fails closed for live provider adapters and disables mock payments in production',async()=>{
  await expect(new EasypaisaAdapter().createTopUp({id:key(),amountPaise:'10000'})).rejects.toMatchObject({code:'PROVIDER_UNAVAILABLE'});await expect(new JazzCashAdapter().createPayout({id:key(),amountPaise:'10000'})).rejects.toMatchObject({code:'PROVIDER_UNAVAILABLE'});expect(new BankTransferAdapter().verifyWebhook(Buffer.from('{}'),'anything')).toBe(false);
  const live=new FinanceService(fixture.db,{...testConfig(fixture.url),NODE_ENV:'production'});await expect(live.createTopUp(driverId,{amountPaise:'10000',provider:'MOCK',idempotencyKey:key()})).rejects.toMatchObject({code:'PROVIDER_UNAVAILABLE'});
 });
});
