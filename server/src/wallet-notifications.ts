import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {Database} from './db.js';
import type {Prisma} from './generated/prisma/client.js';
import type {Config} from './config.js';
import {seal,unseal} from './encryption.js';
import {displayPkr} from '@safar/shared';

export async function notifyRechargeUsage(tx:Prisma.TransactionClient,wallet:{id:string;rechargeBasePaise:bigint;rechargeUsedPaise:bigint;rechargeCycle:number;balancePaise:bigint}){
 if(wallet.rechargeBasePaise>0n)for(const threshold of [80,90])if(wallet.rechargeUsedPaise*100n>=wallet.rechargeBasePaise*BigInt(threshold)){
  await notifyWallet(tx,{walletId:wallet.id,eventKey:`recharge:${wallet.id}:${wallet.rechargeCycle}:${threshold}`,kind:`RECHARGE_${threshold}`,title:`${threshold}% of wallet recharge used`,message:`You have used ${threshold}% of your recharge balance in ride commission. Please recharge. Current balance: ${displayPkr(wallet.balancePaise.toString())}.`});
 }
}

export async function notifyWallet(tx:Prisma.TransactionClient,data:{walletId:string;eventKey:string;kind:string;title:string;message:string}){
 const prior=await tx.walletNotification.findUnique({where:{eventKey:data.eventKey}});if(prior)return prior;
 const row=await tx.walletNotification.create({data}),wallet=await tx.wallet.findUniqueOrThrow({where:{id:data.walletId}});
 if(wallet.userId){
  const devices=await tx.pushDevice.findMany({where:{session:{userId:wallet.userId,revokedAt:null,expiresAt:{gt:new Date()},user:{status:'ACTIVE'}}}});
  if(devices.length)await tx.pushDelivery.createMany({data:devices.map(d=>({deviceId:d.id,notificationId:row.id}))});
 }
 return row;
}
export const pushRegistrationSchema=z.object({token:z.string().regex(/^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$/)}).strict();
export async function registerPush(db:Database,config:Config,sessionId:string,body:unknown){
 const {token}=pushRegistrationSchema.parse(body),tokenHash=createHash('sha256').update(token).digest('hex');
 // Moving a physical device to another session removes pending deliveries for its old account.
 await db.$transaction(async tx=>{
  const previous=await tx.pushDevice.findUnique({where:{tokenHash}});
  if(previous&&previous.sessionId!==sessionId)await tx.pushDevice.delete({where:{id:previous.id}});
  await tx.pushDevice.upsert({where:{tokenHash},update:{},create:{sessionId,tokenHash,tokenEncrypted:seal(config.DATA_ENCRYPTION_KEY,token,`push:${tokenHash}`)}});
 });
 return {registered:true};
}
type ExpoReply={data?:{status?:string;id?:string;details?:{error?:string}}|Record<string,{status?:string;details?:{error?:string}}>};
export async function deliverPushBatch(db:Database,config:Config,send:typeof fetch=fetch){
 const due=await db.pushDelivery.findMany({where:{status:{in:['PENDING','RECEIPT']},nextAttemptAt:{lte:new Date()}},include:{notification:true,device:{include:{session:true}}},take:20,orderBy:{nextAttemptAt:'asc'}});
 for(const job of due){
  const claimed=await db.pushDelivery.updateMany({where:{id:job.id,status:job.status,nextAttemptAt:job.nextAttemptAt},data:{nextAttemptAt:new Date(Date.now()+60000)}});
  if(!claimed.count)continue;
  const session=job.device.session;
  if(session.revokedAt||session.expiresAt<=new Date()||!await db.user.count({where:{id:session.userId,status:'ACTIVE'}})){
   await db.pushDelivery.update({where:{id:job.id},data:{status:'CANCELLED'}});continue;
  }
  try{
   const receipt=job.status==='RECEIPT';
   const response=await send(`https://exp.host/--/api/v2/push/${receipt?'getReceipts':'send'}`,{method:'POST',headers:{'Content-Type':'application/json',...(config.EXPO_ACCESS_TOKEN?{Authorization:`Bearer ${config.EXPO_ACCESS_TOKEN}`}:{})},body:JSON.stringify(receipt?{ids:[job.ticketId]}:{to:unseal(config.DATA_ENCRYPTION_KEY,job.device.tokenEncrypted,`push:${job.device.tokenHash}`),title:job.notification.title,body:job.notification.message,sound:'default',channelId:'wallet',data:{url:'/phone-login',notificationId:job.notificationId}}),signal:AbortSignal.timeout(10000)});
   if(!response.ok)throw new Error('Push unavailable');
   const payload=await response.json() as ExpoReply;
   const ticket=receipt?(payload.data as Record<string,{status?:string;details?:{error?:string}}> | undefined)?.[job.ticketId!]:payload.data as {status?:string;id?:string;details?:{error?:string}}|undefined;
   if(ticket?.details?.error==='DeviceNotRegistered'){await db.pushDevice.delete({where:{id:job.deviceId}});continue;}
   if(ticket?.status!=='ok')throw new Error('Push delivery failed');
   const ticketId='id' in ticket&&typeof ticket.id==='string'?ticket.id:job.ticketId;
   if(!receipt&&!ticketId)throw new Error('Missing push ticket');
   await db.pushDelivery.update({where:{id:job.id},data:{status:receipt?'DELIVERED':'RECEIPT',ticketId,attempts:0,nextAttemptAt:new Date(Date.now()+15*60000)}});
  }catch{
   // A crash after Expo accepts a message can cause a duplicate on retry; the inbox stays unique.
   await db.pushDelivery.updateMany({where:{id:job.id},data:{attempts:{increment:1},status:job.attempts>=5?'FAILED':job.status,nextAttemptAt:new Date(Date.now()+Math.min(3600000,30000*2**job.attempts))}});
  }
 }
}
export function startPushWorker(db:Database,config:Config){
 let running=false;
 const tick=async()=>{if(running)return;running=true;try{await deliverPushBatch(db,config);}catch{/* Durable queue retries on the next tick. */}finally{running=false;}};
 const timer=setInterval(()=>void tick(),10000);timer.unref();void tick();return ()=>clearInterval(timer);
}
