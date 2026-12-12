import {createHmac,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {moneyPaiseSchema,financeKeySchema,displayPkr} from '@safar/shared';
import type {Database} from './db.js';
import type {Config} from './config.js';
import type {Prisma} from './generated/prisma/client.js';
import {AppError} from './errors.js';
import {fingerprint,commissionPaise,postJournal,lockWallets} from './ledger.js';
import {MockAdapter,BankTransferAdapter,mockWebhookSchema} from './payments.js';
import {seal,unseal} from './encryption.js';
import {notifyWallet,notifyRechargeUsage} from './wallet-notifications.js';
type Tx=Prisma.TransactionClient;
function fail(message:string,code='INVALID_STATE',status=409):never{throw new AppError(status,code,message);}
const payoutSchema=z.object({holder:z.string().trim().min(2).max(100),account:z.string().trim().min(5).max(100),bank:z.string().trim().min(2).max(100).optional()}).strict();
export const topUpSchema=z.object({amountPaise:moneyPaiseSchema,provider:z.enum(['MOCK','BANK_TRANSFER']),proofId:z.uuid().optional(),idempotencyKey:financeKeySchema}).strict();
export const withdrawalSchema=z.object({amountPaise:moneyPaiseSchema,provider:z.enum(['MOCK','BANK_TRANSFER']),account:payoutSchema,idempotencyKey:financeKeySchema}).strict();
export const adjustmentSchema=z.object({amountPaise:moneyPaiseSchema,direction:z.enum(['CREDIT','DEBIT']),reason:z.string().trim().min(3).max(500),idempotencyKey:financeKeySchema}).strict();
export const financeReviewSchema=z.object({decision:z.enum(['APPROVE','REJECT','PAID']),reason:z.string().trim().min(3).max(500),reference:z.string().trim().min(3).max(100).optional()}).strict();
export const commissionSettingsSchema=z.object({rideRateBps:z.number().int().min(0).max(10000),packageRateBps:z.number().int().min(0).max(10000),minimumBalancePaise:z.string().regex(/^\d{1,12}$/),reason:z.string().trim().min(3).max(500),expectedUpdatedAt:z.iso.datetime()}).strict();
export const driverCommissionSchema=z.object({rateBps:z.number().int().min(0).max(10000).nullable(),expectedOverrideBps:z.number().int().min(0).max(10000).nullable(),reason:z.string().trim().min(3).max(500)}).strict();
export function jsonMoney(value:unknown):unknown{return JSON.parse(JSON.stringify(value,(_k,v)=>typeof v==='bigint'?v.toString():v));}

export class FinanceService {
 readonly mock:MockAdapter;readonly bank=new BankTransferAdapter();
 constructor(readonly db:Database,readonly config:Config){this.mock=new MockAdapter(config.PAYMENT_WEBHOOK_SECRET||createHmac('sha256',config.OTP_HASH_SECRET).update('safar-mock-payment-webhooks-v1').digest('hex'));}
 get mockEnabled(){return this.config.NODE_ENV!=='production'&&this.config.PAYMENT_PROVIDER==='mock';}
 private provider(name:'MOCK'|'BANK_TRANSFER'){if(name==='MOCK'&&!this.mockEnabled)fail('Mock payments are disabled.','PROVIDER_UNAVAILABLE',403);return name==='MOCK'?this.mock:this.bank;}
 private audit(tx:Tx,adminId:string,action:string,entityType:string,entityId:string,metadata:Prisma.InputJsonObject={}){return tx.auditLog.create({data:{actorId:adminId,action,entityType,entityId,metadata}});}
 async driverWallet(userId:string){
  const driver=await this.db.driverProfile.findUnique({where:{userId}});if(!driver)fail('Driver not found.','NOT_FOUND',404);
  return this.db.wallet.upsert({where:{userId},create:{userId},update:{}});
 }
 async accounts(){
  const clearing=await this.db.wallet.upsert({where:{systemKey:'clearing'},create:{systemKey:'clearing',kind:'PAYMENT_CLEARING'},update:{}});
  const revenue=await this.db.wallet.upsert({where:{systemKey:'commission'},create:{systemKey:'commission',kind:'PLATFORM_REVENUE'},update:{}});
  return {clearing,revenue};
 }
 async policy(){return this.db.commissionPolicy.upsert({where:{id:'global'},create:{id:'global'},update:{}});}
 private async reserved(tx:Tx,walletId:string,exceptId?:string){return (await tx.withdrawal.aggregate({where:{walletId,status:{in:['PENDING','PROCESSING']},...(exceptId?{id:{not:exceptId}}:{})},_sum:{amountPaise:true}}))._sum.amountPaise??0n;}
 async overview(userId:string){
  const wallet=await this.driverWallet(userId),policy=await this.policy();
  return this.db.$transaction(async tx=>{
   await lockWallets(tx,[wallet.id]);const w=await tx.wallet.findUniqueOrThrow({where:{id:wallet.id}}),d=await tx.driverProfile.findUniqueOrThrow({where:{userId}}),user=await tx.user.findUniqueOrThrow({where:{id:userId}});
   const reserved=await this.reserved(tx,w.id),available=w.balancePaise-reserved;
   const [rides,earnings,commissions]=await Promise.all([tx.ride.aggregate({where:{driverId:userId,status:'COMPLETED'},_count:true,_sum:{acceptedFarePaise:true}}),tx.walletTransaction.aggregate({where:{walletId:w.id,type:'RIDE_EARNING',direction:'CREDIT'},_sum:{amountPaise:true}}),tx.walletTransaction.aggregate({where:{walletId:w.id,type:'COMMISSION',direction:'DEBIT'},_sum:{amountPaise:true}})]);
   const reason=user.status!=='ACTIVE'?'Account is blocked.':d.status!=='VERIFIED'?'Driver verification is required.':available<policy.minimumDriverBalancePaise?'Top up your wallet to meet the minimum balance.':null;
   const cancelledRides=await tx.ride.count({where:{driverId:userId,status:'CANCELLED'}});
   return {walletId:w.id,balancePaise:w.balancePaise,reservedPaise:reserved,availablePaise:available,minimumBalancePaise:policy.minimumDriverBalancePaise,commissionRateBps:d.commissionOverrideBps??policy.rideRateBps,commissionOverrideBps:d.commissionOverrideBps,driverStatus:d.status,eligible:!reason,eligibilityReason:reason,completedRides:rides._count,cancelledRides,rechargeBasePaise:w.rechargeBasePaise,rechargeUsedPaise:w.rechargeUsedPaise,incomePaise:rides._sum.acceptedFarePaise??earnings._sum.amountPaise??0n,commissionPaidPaise:commissions._sum.amountPaise??0n,paymentMethods:this.mockEnabled?['BANK_TRANSFER','MOCK']:['BANK_TRANSFER'],developmentPayments:this.mockEnabled};
  });
 }
 async assertOnlineEligible(userId:string){const overview=await this.overview(userId);if(!overview.eligible)fail(overview.eligibilityReason||'Driver is not eligible.','DRIVER_NOT_ELIGIBLE',403);return {eligible:true,onlineFeatureAvailable:false};}
 async transactions(userId:string,query:{limit:number;cursor?:string}){
  const wallet=await this.driverWallet(userId);const cursor=query.cursor?await this.db.walletTransaction.findFirst({where:{id:query.cursor,walletId:wallet.id}}):null;
  if(query.cursor&&!cursor)fail('Transaction page not found.','NOT_FOUND',404);
  const rows=await this.db.walletTransaction.findMany({where:{walletId:wallet.id,...(cursor?{sequence:{lt:cursor.sequence}}:{})},include:{creditCorrections:{orderBy:{createdAt:'desc'}},journal:{select:{creditCorrection:{select:{entryId:true}}}}},orderBy:{sequence:'desc'},take:query.limit+1});
  return {items:rows.slice(0,query.limit).map(row=>{
   const {journal,...item}=row,canCorrect=row.direction==='CREDIT'&&['TOPUP','ADJUSTMENT'].includes(row.type)&&!journal.creditCorrection;
   return {...item,canCorrect,correctsEntryId:journal.creditCorrection?.entryId??null,effectiveAmountPaise:canCorrect?row.amountPaise+row.creditCorrections.reduce((n,c)=>n+c.correctedAmountPaise-c.previousAmountPaise,0n):null};
  }),nextCursor:rows.length>query.limit?rows[query.limit-1].id:null};
 }
 async correctCredit(adminId:string,userId:string,entryId:string,body:unknown){
  z.uuid().parse(entryId);
  const amount=z.string().regex(/^(0|[1-9]\d{0,11})$/).refine(v=>BigInt(v)<=100000000000n,'Amount is too large.');
  const input=z.object({correctedAmountPaise:amount,expectedAmountPaise:amount,reason:z.string().trim().min(3).max(500),idempotencyKey:financeKeySchema}).strict().parse(body);
  if(adminId===userId)fail('Another admin must correct your own wallet.','SELF_REVIEW',403);
  const wallet=await this.driverWallet(userId),{clearing}=await this.accounts(),key=`credit-correction:${adminId}:${input.idempotencyKey}`,hash=fingerprint({userId,entryId,...input});
  return this.db.$transaction(async tx=>{
   await lockWallets(tx,[wallet.id,clearing.id]);
   const prior=await tx.ledgerJournal.findUnique({where:{idempotencyKey:key}});
   if(prior){if(prior.requestHash!==hash)fail('This operation key has different values.','IDEMPOTENCY_CONFLICT');return {journalId:prior.id};}
   const entry=await tx.walletTransaction.findFirst({where:{id:entryId,walletId:wallet.id,direction:'CREDIT',type:{in:['TOPUP','ADJUSTMENT']}},include:{creditCorrections:true,journal:{select:{creditCorrection:true}}}});
   if(!entry)fail('Added credit not found for this driver.','NOT_FOUND',404);
   if(entry.journal.creditCorrection)fail('Correct the original credit entry instead.','INVALID_CREDIT',400);
   const previous=entry.amountPaise+entry.creditCorrections.reduce((n,c)=>n+c.correctedAmountPaise-c.previousAmountPaise,0n),corrected=BigInt(input.correctedAmountPaise),delta=corrected-previous;
   if(previous!==BigInt(input.expectedAmountPaise))fail('This credit was already corrected. Refresh the wallet first.','STALE_CREDIT');
   if(delta===0n)fail('Enter a different amount, or choose reverse to set this credit to zero.','NO_CHANGE',400);
   const current=await tx.wallet.findUniqueOrThrow({where:{id:wallet.id}});
   if(delta<0n&&current.balancePaise-await this.reserved(tx,wallet.id)<-delta)fail('Available balance is too low for this correction. Funds may have been spent or reserved for withdrawal.','INSUFFICIENT_BALANCE');
   const reference=`${corrected===0n?'Reversal':'Correction'} of credit ${entry.id}: ${input.reason}`;
   const journal=await postJournal(tx,{key,hash,reference,fundingEvent:false,entries:[{walletId:wallet.id,type:'ADJUSTMENT',delta},{walletId:clearing.id,type:'ADJUSTMENT',delta:-delta}]});
   await tx.walletCreditCorrection.create({data:{entryId:entry.id,journalId:journal.id,previousAmountPaise:previous,correctedAmountPaise:corrected,reason:input.reason}});
   // A correction adjusts the existing recharge base, without erasing commission usage.
   const base=current.rechargeBasePaise+delta;
   const updated=await tx.wallet.update({where:{id:wallet.id},data:{rechargeBasePaise:base>0n?base:0n}});
   await notifyWallet(tx,{walletId:wallet.id,eventKey:`correction:${journal.id}`,kind:'WALLET_CORRECTED',title:corrected===0n?'Wallet credit reversed':'Wallet credit corrected',message:`An added credit was corrected from ${displayPkr(previous.toString())} to ${displayPkr(corrected.toString())}. Balance: ${displayPkr(updated.balancePaise.toString())}. Reason: ${input.reason}`});
   await notifyRechargeUsage(tx,updated);
   await this.audit(tx,adminId,'WALLET_CREDIT_CORRECTED','WalletTransaction',entry.id,{journalId:journal.id,previousAmountPaise:previous.toString(),correctedAmountPaise:corrected.toString(),reason:input.reason});
   return {journalId:journal.id,balancePaise:updated.balancePaise,correctedAmountPaise:corrected};
  });
 }
 async drivers(query:{limit:number;cursor?:string;search?:string}){
  const rows=await this.db.driverProfile.findMany({where:{...(query.cursor?{id:{gt:query.cursor}}:{}),...(query.search?{user:{OR:[{fullName:{contains:query.search,mode:'insensitive'}},{phone:{contains:query.search}}]}}:{})},select:{id:true,userId:true,status:true,commissionOverrideBps:true,serviceCity:true,serviceAreas:true,presence:true,user:{select:{fullName:true,phone:true,status:true,wallet:{select:{balancePaise:true,id:true}}}}},orderBy:{id:'asc'},take:query.limit+1});
  const ids=rows.slice(0,query.limit).map(r=>r.userId),policy=await this.policy();
  const [rides,commissions]=await Promise.all([
   this.db.ride.groupBy({by:['driverId','status'],where:{driverId:{in:ids}},_count:true,_sum:{acceptedFarePaise:true}}),
   this.db.walletTransaction.groupBy({by:['walletId'],where:{wallet:{userId:{in:ids}},type:'COMMISSION',direction:'DEBIT'},_sum:{amountPaise:true}}),
  ]);
  return {items:rows.slice(0,query.limit).map(d=>{
   const mine=rides.filter(r=>r.driverId===d.userId),done=mine.find(r=>r.status==='COMPLETED');
   const commission=commissions.find(c=>c.walletId===d.user.wallet?.id)?._sum.amountPaise??0n;
   const active=mine.find(r=>['ACCEPTED','ARRIVED','STARTED'].includes(r.status));
   return {...d,commissionRateBps:d.commissionOverrideBps??policy.rideRateBps,completedRides:done?._count??0,cancelledRides:mine.find(r=>r.status==='CANCELLED')?._count??0,totalRides:mine.reduce((n,r)=>n+r._count,0),incomePaise:done?._sum.acceptedFarePaise??0n,commissionPaidPaise:commission,netIncomePaise:(done?._sum.acceptedFarePaise??0n)-commission,activity:active?'ON_RIDE':d.presence?.isOnline&&d.presence.lastSeenAt.getTime()>Date.now()-90000?'ONLINE':'OFFLINE'};
  }),nextCursor:rows.length>query.limit?rows[query.limit-1].id:null};
 }
 async dashboard(){
  const [drivers,rides,commission,pending]=await Promise.all([
   this.db.driverProfile.groupBy({by:['status'],_count:true}),
   this.db.ride.groupBy({by:['status'],_count:true,_sum:{acceptedFarePaise:true}}),
   this.db.walletTransaction.aggregate({where:{type:'COMMISSION',direction:'DEBIT',wallet:{userId:{not:null}}},_sum:{amountPaise:true}}),
   this.db.topUp.count({where:{status:'PENDING',provider:'BANK_TRANSFER'}}),
  ]);
  const completed=rides.find(r=>r.status==='COMPLETED');
  return {totalDrivers:drivers.reduce((n,d)=>n+d._count,0),driverStatuses:Object.fromEntries(drivers.map(d=>[d.status,d._count])),completedRides:completed?._count??0,cancelledRides:rides.find(r=>r.status==='CANCELLED')?._count??0,incomePaise:completed?._sum.acceptedFarePaise??0n,commissionPaise:commission._sum.amountPaise??0n,pendingBankProofs:pending};
 }
 async notifications(userId:string,query:{limit:number;cursor?:string}){
  const wallet=await this.driverWallet(userId);
  const cursor=query.cursor?await this.db.walletNotification.findFirst({where:{id:query.cursor,walletId:wallet.id}}):null;
  if(query.cursor&&!cursor)fail('Notification page not found.','NOT_FOUND',404);
  const rows=await this.db.walletNotification.findMany({where:{walletId:wallet.id,...(cursor?{OR:[{createdAt:{lt:cursor.createdAt}},{createdAt:cursor.createdAt,id:{lt:cursor.id}}]}:{})},orderBy:[{createdAt:'desc'},{id:'desc'}],take:query.limit+1});
  return {items:rows.slice(0,query.limit),nextCursor:rows.length>query.limit?rows[query.limit-1].id:null,unread:await this.db.walletNotification.count({where:{walletId:wallet.id,readAt:null}})};
 }
 async readNotification(userId:string,id:string){z.uuid().parse(id);const w=await this.driverWallet(userId);await this.db.walletNotification.updateMany({where:{id,walletId:w.id,readAt:null},data:{readAt:new Date()}});return {saved:true};}
 async adjustment(adminId:string,userId:string,body:unknown){
  const input=adjustmentSchema.parse(body),wallet=await this.driverWallet(userId),{clearing}=await this.accounts();const amount=BigInt(input.amountPaise),delta=input.direction==='CREDIT'?amount:-amount,key=`adjustment:${adminId}:${input.idempotencyKey}`,hash=fingerprint({userId,...input});
  if(adminId===userId)fail('Another admin must adjust your own wallet.','SELF_REVIEW',403);
  return this.db.$transaction(async tx=>{
   await lockWallets(tx,[wallet.id,clearing.id]);const prior=await tx.ledgerJournal.findUnique({where:{idempotencyKey:key}});if(prior){if(prior.requestHash!==hash)fail('This operation key was already used for different values.','IDEMPOTENCY_CONFLICT');return {journalId:prior.id};}
   const current=await tx.wallet.findUniqueOrThrow({where:{id:wallet.id}});if(delta<0n&&current.balancePaise-await this.reserved(tx,wallet.id)<amount)fail('Available wallet balance is insufficient.','INSUFFICIENT_BALANCE');
   const journal=await postJournal(tx,{key,hash,reference:input.reason,entries:[{walletId:wallet.id,type:'ADJUSTMENT',delta},{walletId:clearing.id,type:'ADJUSTMENT',delta:-delta}]});
   await this.audit(tx,adminId,'WALLET_ADJUSTMENT','Wallet',wallet.id,{journalId:journal.id,reason:input.reason,direction:input.direction,amountPaise:input.amountPaise});return {journalId:journal.id};
  });
 }
 async bankDeposit(adminId:string,userId:string,body:unknown){
  const input=z.object({amountPaise:moneyPaiseSchema,reference:z.string().trim().min(3).max(100),reason:z.string().trim().min(3).max(500),idempotencyKey:financeKeySchema}).strict().parse(body);
  if(adminId===userId)fail('Another admin must verify your deposit.','SELF_REVIEW',403);
  const wallet=await this.driverWallet(userId),{clearing}=await this.accounts(),key=`bank-deposit:${adminId}:${input.idempotencyKey}`,hash=fingerprint({userId,...input});
  return this.db.$transaction(async tx=>{
   await lockWallets(tx,[wallet.id,clearing.id]);const prior=await tx.topUp.findUnique({where:{idempotencyKey:key}});
   if(prior){if(prior.requestHash!==hash)fail('This operation key has different values.','IDEMPOTENCY_CONFLICT');return {id:prior.id,status:prior.status};}
   const reference=`BANK_TRANSFER:${input.reference.toUpperCase()}`;
   if(await tx.topUp.findFirst({where:{providerReference:reference}}))fail('This bank reference has already been credited.','DUPLICATE_BANK_REFERENCE');
   const row=await tx.topUp.create({data:{walletId:wallet.id,provider:'BANK_TRANSFER',providerReference:reference,amountPaise:BigInt(input.amountPaise),status:'SUCCEEDED',confirmedAt:new Date(),reviewedById:adminId,reviewNote:input.reason,idempotencyKey:key,requestHash:hash}});
   await postJournal(tx,{key:`topup-confirm:${row.id}`,hash:fingerprint({id:row.id,amount:row.amountPaise}),reference,entries:[{walletId:wallet.id,type:'TOPUP',delta:row.amountPaise},{walletId:clearing.id,type:'TOPUP',delta:-row.amountPaise}]});
   await this.audit(tx,adminId,'BANK_DEPOSIT_CREDITED','TopUp',row.id,{amountPaise:input.amountPaise,reference,reason:input.reason});return {id:row.id,status:row.status};
  });
 }
 async createTopUp(userId:string,body:unknown){
  const input=topUpSchema.parse(body),adapter=this.provider(input.provider),wallet=await this.driverWallet(userId),key=`topup:${userId}:${input.idempotencyKey}`,hash=fingerprint(input);
  return this.db.$transaction(async tx=>{
   await lockWallets(tx,[wallet.id]);const previous=await tx.topUp.findUnique({where:{idempotencyKey:key}});if(previous){if(previous.requestHash!==hash)fail('This operation key has different values.','IDEMPOTENCY_CONFLICT');return previous;}
   if(input.provider==='BANK_TRANSFER'&&(!input.proofId||!await tx.document.findFirst({where:{id:input.proofId,ownerId:userId,kind:'BANK_PROOF',uploadedAt:{not:null}}})))fail('Upload your bank-transfer proof.','PROOF_REQUIRED',400);
   const id=randomUUID();const provider=await adapter.createTopUp({id,amountPaise:input.amountPaise});
   return tx.topUp.create({data:{id,walletId:wallet.id,provider:input.provider,providerReference:input.provider==='MOCK'?provider.reference:null,idempotencyKey:key,requestHash:hash,amountPaise:BigInt(input.amountPaise),proofId:input.proofId}});
  });
 }
 async confirmMock(actorId:string,isAdmin:boolean,topUpId:string,reason='Admin confirmed a development mock payment'){
  z.uuid().parse(topUpId);this.provider('MOCK');const topup=await this.db.topUp.findFirst({where:{id:topUpId,provider:'MOCK',...(!isAdmin?{wallet:{userId:actorId}}:{})}});if(!topup)fail('Top-up not found.','NOT_FOUND',404);
  const body=Buffer.from(JSON.stringify({topUpId:topup.id,reference:topup.providerReference,amountPaise:topup.amountPaise.toString(),status:'SUCCEEDED'}));
  return this.webhook(body,this.mock.sign(body),isAdmin?{adminId:actorId,reason}:undefined);
 }
 async webhook(body:Buffer,signature:string,review?:{adminId:string;reason:string}){
  this.provider('MOCK');if(!Buffer.isBuffer(body)||!this.mock.verifyWebhook(body,signature))fail('Invalid payment signature.','INVALID_SIGNATURE',401);
  let data:z.infer<typeof mockWebhookSchema>;try{data=mockWebhookSchema.parse(JSON.parse(body.toString()));}catch{fail('Invalid payment notification.','INVALID_WEBHOOK',400);}
  const found=await this.db.topUp.findUnique({where:{id:data.topUpId}});if(!found||found.provider!=='MOCK'||found.providerReference!==data.reference||found.amountPaise!==BigInt(data.amountPaise))fail('Payment does not match its pending request.','PAYMENT_MISMATCH',400);
  const {clearing}=await this.accounts();
  return this.db.$transaction(async tx=>{
   await lockWallets(tx,[found.walletId,clearing.id]);const row=await tx.topUp.findUniqueOrThrow({where:{id:found.id}});if(row.status==='SUCCEEDED')return {status:row.status};if(row.status!=='PENDING')fail('This payment request is no longer pending.');
   await postJournal(tx,{key:`topup-confirm:${row.id}`,hash:fingerprint({id:row.id,amount:row.amountPaise}),reference:data.reference,entries:[{walletId:row.walletId,type:'TOPUP',delta:row.amountPaise},{walletId:clearing.id,type:'TOPUP',delta:-row.amountPaise}]});
   await tx.topUp.update({where:{id:row.id},data:{status:'SUCCEEDED',confirmedAt:new Date(),...(review?{reviewedById:review.adminId,reviewNote:review.reason}:{})}});
   if(review)await this.audit(tx,review.adminId,'MOCK_TOPUP_CONFIRMED','TopUp',row.id,{reason:review.reason});return {status:'SUCCEEDED'};
  });
 }
 async reviewTopUp(adminId:string,requestId:string,body:unknown){
  z.uuid().parse(requestId);const input=financeReviewSchema.parse(body);if(input.decision==='PAID')fail('Choose approve or reject.','VALIDATION_ERROR',400);
  const found=await this.db.topUp.findUnique({where:{id:requestId},include:{wallet:true}});if(!found)fail('Top-up not found.','NOT_FOUND',404);if(found.wallet.userId===adminId)fail('Another admin must review your own money request.','SELF_REVIEW',403);
  if(input.decision==='APPROVE'&&found.provider==='MOCK')return this.confirmMock(adminId,true,found.id,input.reason);
  if(input.decision==='APPROVE'&&!input.reference)fail('Enter the verified bank transfer reference.','REFERENCE_REQUIRED',400);
  const {clearing}=await this.accounts();
  return this.db.$transaction(async tx=>{
   await lockWallets(tx,[found.walletId,clearing.id]);const row=await tx.topUp.findUniqueOrThrow({where:{id:requestId}});
   if(row.status!=='PENDING')fail('This request has already been reviewed.');
   const status=input.decision==='REJECT'?'REJECTED':'SUCCEEDED',reference=input.reference?`BANK_TRANSFER:${input.reference.toUpperCase()}`:null;
   if(status==='SUCCEEDED'){await postJournal(tx,{key:`topup-confirm:${row.id}`,hash:fingerprint({id:row.id,amount:row.amountPaise}),reference:reference!,entries:[{walletId:row.walletId,type:'TOPUP',delta:row.amountPaise},{walletId:clearing.id,type:'TOPUP',delta:-row.amountPaise}]});}
   await tx.topUp.update({where:{id:row.id},data:{status,reviewedById:adminId,reviewNote:input.reason,...(status==='SUCCEEDED'?{confirmedAt:new Date(),providerReference:reference}:{})}});
   await this.audit(tx,adminId,`TOPUP_${status}`,'TopUp',row.id,{reason:input.reason,reference});return {status};
  });
 }
 async createWithdrawal(userId:string,body:unknown){
  const input=withdrawalSchema.parse(body);this.provider(input.provider);const wallet=await this.driverWallet(userId),key=`withdrawal:${userId}:${input.idempotencyKey}`,hash=fingerprint(input);
  return this.db.$transaction(async tx=>{
   await lockWallets(tx,[wallet.id]);const previous=await tx.withdrawal.findUnique({where:{idempotencyKey:key}});if(previous){if(previous.requestHash!==hash)fail('This operation key has different values.','IDEMPOTENCY_CONFLICT');return {id:previous.id,status:previous.status};}
   const current=await tx.wallet.findUniqueOrThrow({where:{id:wallet.id}});if(current.balancePaise-await this.reserved(tx,wallet.id)<BigInt(input.amountPaise))fail('Available wallet balance is insufficient.','INSUFFICIENT_BALANCE');
   const id=randomUUID();await tx.withdrawal.create({data:{id,walletId:wallet.id,provider:input.provider,amountPaise:BigInt(input.amountPaise),idempotencyKey:key,requestHash:hash,payoutAccountEncrypted:seal(this.config.DATA_ENCRYPTION_KEY,input.account,`payout:${id}`)}});return {id,status:'PENDING'};
  });
 }
 async reviewWithdrawal(adminId:string,requestId:string,body:unknown){
  z.uuid().parse(requestId);const input=financeReviewSchema.parse(body),found=await this.db.withdrawal.findUnique({where:{id:requestId},include:{wallet:true}});if(!found)fail('Withdrawal not found.','NOT_FOUND',404);if(found.wallet.userId===adminId)fail('Another admin must review your own money request.','SELF_REVIEW',403);
  if(input.decision==='PAID'&&(!input.reference||found.provider!=='BANK_TRANSFER'))fail('A manual bank payout requires its paid reference.','REFERENCE_REQUIRED',400);
  const {clearing}=await this.accounts();return this.db.$transaction(async tx=>{
   await lockWallets(tx,[found.walletId,clearing.id]);const row=await tx.withdrawal.findUniqueOrThrow({where:{id:requestId}});
   if(input.decision==='REJECT'){
    if(!['PENDING','PROCESSING'].includes(row.status))fail('This request is already final.');await tx.withdrawal.update({where:{id:row.id},data:{status:'REJECTED',reviewedById:adminId,reviewNote:input.reason}});await this.audit(tx,adminId,'WITHDRAWAL_REJECTED','Withdrawal',row.id,{reason:input.reason});return {status:'REJECTED'};
   }
   if(input.decision==='APPROVE'&&row.status!=='PENDING'||input.decision==='PAID'&&row.status!=='PROCESSING')fail('The withdrawal changed. Reload it before reviewing.');
   const wallet=await tx.wallet.findUniqueOrThrow({where:{id:row.walletId}});if(wallet.balancePaise-await this.reserved(tx,wallet.id,row.id)<row.amountPaise)fail('Available wallet balance is insufficient.','INSUFFICIENT_BALANCE');
   if(input.decision==='APPROVE'&&row.provider==='BANK_TRANSFER'){await tx.withdrawal.update({where:{id:row.id},data:{status:'PROCESSING',reviewedById:adminId,reviewNote:input.reason}});await this.audit(tx,adminId,'WITHDRAWAL_APPROVED','Withdrawal',row.id,{reason:input.reason});return {status:'PROCESSING'};}
   const provider=row.provider==='MOCK'?await this.provider('MOCK').createPayout({id:row.id,amountPaise:row.amountPaise.toString()}):{reference:`BANK_TRANSFER:${input.reference!.toUpperCase()}`,status:'SUCCEEDED'};
   await postJournal(tx,{key:`withdrawal-paid:${row.id}`,hash:fingerprint({id:row.id,amount:row.amountPaise}),reference:provider.reference,entries:[{walletId:row.walletId,type:'WITHDRAWAL',delta:-row.amountPaise},{walletId:clearing.id,type:'WITHDRAWAL',delta:row.amountPaise}]});
   await tx.withdrawal.update({where:{id:row.id},data:{status:'SUCCEEDED',paidAt:new Date(),reviewedById:adminId,reviewNote:input.reason,providerReference:provider.reference}});await this.audit(tx,adminId,'WITHDRAWAL_PAID','Withdrawal',row.id,{reason:input.reason,reference:provider.reference});return {status:'SUCCEEDED'};
  });
 }
 async requests(kind:'top-ups'|'withdrawals',actorId:string,isAdmin:boolean,query:{limit:number;cursor?:string;status?:string;driverId?:string}){
  const where={...(query.cursor?{id:{gt:query.cursor}}:{}),...(query.status?{status:query.status as 'PENDING'}:{}),...(!isAdmin?{wallet:{userId:actorId}}:query.driverId?{wallet:{userId:query.driverId}}:{})};
  const rows=kind==='top-ups'?await this.db.topUp.findMany({where,include:{wallet:{select:{user:{select:{id:true,fullName:true,phone:true}}}}},orderBy:{id:'asc'},take:query.limit+1}):await this.db.withdrawal.findMany({where,include:{wallet:{select:{user:{select:{id:true,fullName:true,phone:true}}}}},orderBy:{id:'asc'},take:query.limit+1});
  if(isAdmin)await this.audit(this.db,actorId,'FINANCE_REQUESTS_VIEW','Finance',kind);
  return {items:rows.slice(0,query.limit).map(row=>{const {wallet,requestHash,idempotencyKey,...item}=row;if('payoutAccountEncrypted' in item){const {payoutAccountEncrypted,...safe}=item;return {...safe,driver:wallet.user,payoutAccount:unseal(this.config.DATA_ENCRYPTION_KEY,payoutAccountEncrypted,`payout:${item.id}`)};}return {...item,driver:wallet.user};}),nextCursor:rows.length>query.limit?rows[query.limit-1].id:null};
 }
 async settings(){const p=await this.policy();return {...p,minimumBalancePaise:p.minimumDriverBalancePaise};}
 async updateSettings(adminId:string,body:unknown){
  const input=commissionSettingsSchema.parse(body);await this.policy();return this.db.$transaction(async tx=>{
   await tx.$queryRaw`SELECT id FROM commission_policies WHERE id='global' FOR UPDATE`;const p=await tx.commissionPolicy.findUniqueOrThrow({where:{id:'global'}});if(p.updatedAt.toISOString()!==input.expectedUpdatedAt)fail('Settings changed. Reload them first.','STALE_SETTINGS');
   for(const [scope,oldRateBps,newRateBps] of [['RIDE',p.rideRateBps,input.rideRateBps],['PACKAGE',p.packageRateBps,input.packageRateBps]] as const)if(oldRateBps!==newRateBps)await tx.commissionRateChange.create({data:{scope,oldRateBps,newRateBps,adminId,reason:input.reason}});
   await tx.commissionPolicy.update({where:{id:'global'},data:{rideRateBps:input.rideRateBps,packageRateBps:input.packageRateBps,minimumDriverBalancePaise:BigInt(input.minimumBalancePaise)}});
   await this.audit(tx,adminId,'COMMISSION_SETTINGS_CHANGED','CommissionPolicy','global',{reason:input.reason,oldMinimumBalancePaise:p.minimumDriverBalancePaise.toString(),newMinimumBalancePaise:input.minimumBalancePaise});return {saved:true};
  });
 }
 async updateDriverRate(adminId:string,userId:string,body:unknown){
  const input=driverCommissionSchema.parse(body);await this.policy();return this.db.$transaction(async tx=>{
   await tx.$queryRaw`SELECT id FROM commission_policies WHERE id='global' FOR UPDATE`;const policy=await tx.commissionPolicy.findUniqueOrThrow({where:{id:'global'}});
   await tx.$queryRaw`SELECT id FROM driver_profiles WHERE "userId"=${userId}::uuid FOR UPDATE`;const d=await tx.driverProfile.findUniqueOrThrow({where:{userId}});if(d.commissionOverrideBps!==input.expectedOverrideBps)fail('Driver rate changed. Reload first.','STALE_SETTINGS');
   if(d.commissionOverrideBps===input.rateBps)return {saved:true};await tx.driverProfile.update({where:{id:d.id},data:{commissionOverrideBps:input.rateBps}});
   await tx.commissionRateChange.create({data:{scope:'DRIVER',driverId:d.id,oldRateBps:d.commissionOverrideBps??policy.rideRateBps,newRateBps:input.rateBps??policy.rideRateBps,oldOverrideBps:d.commissionOverrideBps,newOverrideBps:input.rateBps,adminId,reason:input.reason}});
   await this.audit(tx,adminId,'DRIVER_COMMISSION_CHANGED','DriverProfile',d.id,{reason:input.reason});return {saved:true};
  });
 }
 async rateHistory(query:{limit:number;cursor?:string;driverId?:string}){const rows=await this.db.commissionRateChange.findMany({where:{...(query.cursor?{id:{gt:query.cursor}}:{}),...(query.driverId?{driver:{userId:query.driverId}}:{})},orderBy:{id:'asc'},take:query.limit+1});return {items:rows.slice(0,query.limit),nextCursor:rows.length>query.limit?rows[query.limit-1].id:null};}
 // Called by the ride lifecycle in Phase 4, never by an unprotected finance endpoint.
 private async completionNotice(tx:Tx,ride:{id:string;passengerId:string;driverId:string|null},commission:bigint){
  for(const uid of [ride.passengerId,ride.driverId!]){const wallet=await tx.wallet.upsert({where:{userId:uid},create:{userId:uid},update:{}});await notifyWallet(tx,{walletId:wallet.id,eventKey:`ride-completed:${ride.id}:${uid}`,kind:'RIDE_COMPLETED',title:'Ride completed',message:uid===ride.driverId?`Ride completed. Commission deducted: ${displayPkr(commission.toString())}.`:'Your ride is complete. You can now rate your driver from travel history.'});}
 }
 async settleCompletedRide(rideId:string,completingDriverId?:string){
  z.uuid().parse(rideId);const ride=await this.db.ride.findUniqueOrThrow({where:{id:rideId}});if(!ride.driverId)fail('Ride has no driver.');const driver=await this.driverWallet(ride.driverId),passenger=await this.db.wallet.upsert({where:{userId:ride.passengerId},create:{userId:ride.passengerId},update:{}}),{clearing,revenue}=await this.accounts();
  return this.db.$transaction(async tx=>{
   await tx.$queryRaw`SELECT id FROM rides WHERE id=${rideId}::uuid FOR UPDATE`;let current=await tx.ride.findUniqueOrThrow({where:{id:rideId}});
   if(completingDriverId){if(current.driverId!==completingDriverId)fail('This ride belongs to another driver.','FORBIDDEN',403);if(current.status==='STARTED')current=await tx.ride.update({where:{id:rideId},data:{status:'COMPLETED',completedAt:new Date(),version:{increment:1}}});}
   if(current.status!=='COMPLETED'||current.acceptedFarePaise===null||current.commissionRateBps===null)fail('Only a completed ride with a commission snapshot can settle.');
   const fare=current.acceptedFarePaise,commission=commissionPaise(fare,current.commissionRateBps),key=`ride-settlement:${rideId}`,hash=fingerprint({rideId,fare,rate:current.commissionRateBps,payment:current.paymentMethod});
   if(current.paymentMethod==='CASH'&&commission===0n){await tx.ride.update({where:{id:rideId},data:{commissionPaise:0n}});await this.completionNotice(tx,current,0n);return {commissionPaise:0n};}
   const entries:Parameters<typeof postJournal>[1]['entries']=current.paymentMethod==='CASH'?[{walletId:driver.id,type:'COMMISSION',delta:-commission},{walletId:revenue.id,type:'COMMISSION',delta:commission}]:[{walletId:passenger.id,type:'RIDE_EARNING',delta:-fare},{walletId:driver.id,type:'RIDE_EARNING',delta:fare},...(commission?[{walletId:driver.id,type:'COMMISSION' as const,delta:-commission},{walletId:revenue.id,type:'COMMISSION' as const,delta:commission}]:[])];
   await lockWallets(tx,entries.map(e=>e.walletId));const prior=await tx.ledgerJournal.findUnique({where:{idempotencyKey:key}});if(prior){if(prior.requestHash!==hash)fail('Ride settlement changed.','IDEMPOTENCY_CONFLICT');return {commissionPaise:current.commissionPaise};}
   if(current.paymentMethod==='WALLET'){const w=await tx.wallet.findUniqueOrThrow({where:{id:passenger.id}});if(w.balancePaise-await this.reserved(tx,w.id)<fare)fail('Passenger wallet balance is insufficient.','INSUFFICIENT_BALANCE');}
   await postJournal(tx,{key,hash,reference:`Ride ${rideId}`,rideId,entries});await tx.ride.update({where:{id:rideId},data:{commissionPaise:commission}});
   await this.completionNotice(tx,current,commission);
   return {commissionPaise:commission};
  });
 }
}
