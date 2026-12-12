import {z} from 'zod';
import type {Database} from './db.js';
import {AppError} from './errors.js';
import {publicUser} from './auth-service.js';

export const accountStatusSchema=z.object({status:z.enum(['ACTIVE','DEACTIVATED','SUSPENDED']),expectedStatus:z.enum(['ACTIVE','BLOCKED','DEACTIVATED','SUSPENDED']),reason:z.string().trim().min(3).max(500)}).strict();

export async function changeAccountStatus(db:Database,adminId:string,userId:string,raw:unknown){
 const input=accountStatusSchema.parse(raw);
 return db.$transaction(async tx=>{
  // Lock both identities in a stable order; permissions and the displayed state
  // must still be current when the decision commits.
  const ids=[adminId,userId].sort();
  for(const id of ids)await tx.$queryRaw`SELECT id FROM users WHERE id=${id}::uuid FOR UPDATE`;
  const admin=await tx.user.findUnique({where:{id:adminId}});
  if(admin?.status!=='ACTIVE'||!admin.roles.includes('ADMIN'))throw new AppError(403,'FORBIDDEN','Administrator access is required.');
  const user=await tx.user.findUnique({where:{id:userId}});
  if(!user)throw new AppError(404,'NOT_FOUND','Account not found.');
  if(user.roles.includes('ADMIN'))throw new AppError(403,'ADMIN_ACCOUNT_PROTECTED','Administrator accounts cannot be changed from the member directory.');
  if(user.status!==input.expectedStatus)throw new AppError(409,'STALE_ACCOUNT','This account changed. Refresh the directory and review its current status.');
  if(user.status===input.status)return {user:publicUser(user),changed:false};
  const now=new Date();
  const updated=await tx.user.update({where:{id:userId},data:{status:input.status}});
  if(input.status!=='ACTIVE'){
   await tx.authSession.updateMany({where:{userId,revokedAt:null},data:{revokedAt:now,providerAccessEncrypted:null,providerRefreshEncrypted:null}});
   if(user.phone)await tx.otpChallenge.updateMany({where:{phone:user.phone,consumedAt:null,invalidatedAt:null},data:{invalidatedAt:now}});
   await tx.driverPresence.updateMany({where:{driver:{userId}},data:{isOnline:false}});
  }
  await tx.auditLog.create({data:{actorId:adminId,action:'ACCOUNT_STATUS_CHANGED',entityType:'User',entityId:userId,metadata:{previousStatus:user.status,status:input.status,reason:input.reason}}});
  return {user:publicUser(updated),changed:true};
 });
}
