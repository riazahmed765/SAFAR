import { randomUUID, createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import sharp from 'sharp';
import { z } from 'zod';
import { documentKinds, driverApplicationSchema, passengerRegistrationSchema, profileChangeSchema, type ProfileValues } from '@safar/shared';
import type { Database } from './db.js';
import type { Config } from './config.js';
import type { Prisma } from './generated/prisma/client.js';
import type { ObjectStorage } from './storage.js';
import { encrypt, decrypt, seal, unseal } from './encryption.js';
import { AppError, invalidOtp } from './errors.js';
import { equalHash, otpDigest } from './security.js';
type Tx = Prisma.TransactionClient;
function fail(message:string,code='INVALID_STATE',status=409):never {throw new AppError(status,code,message);}
const id=z.uuid();
const docSelect={id:true,kind:true} as const;
const includeDriver={vehicle:true,documents:{include:{document:{select:docSelect}}}} as const;
export const reviewSchema=z.object({decision:z.enum(['VERIFIED','REJECTED','SUSPENDED']),reason:z.string().trim().min(3).max(1000).optional(),expectedSubmittedAt:z.iso.datetime().nullable()}).strict().refine(v=>v.decision==='VERIFIED'||!!v.reason,'Enter a reason.');
export const profileReviewSchema=z.object({decision:z.enum(['APPROVED','REJECTED']),reason:z.string().trim().min(3).max(1000).optional()}).strict().refine(v=>v.decision==='APPROVED'||!!v.reason,'Enter a rejection note.');

export class RegistrationService {
 constructor(readonly db:Database,readonly config:Config,readonly storage:ObjectStorage,readonly now:()=>Date=()=>new Date()) {}
 private audit(tx:Tx,actorId:string,action:string,entityType:string,entityId:string) { return tx.auditLog.create({data:{actorId,action,entityType,entityId,metadata:{}}}); }
 private async lock(tx:Tx,userId:string) { await tx.$queryRaw`SELECT id FROM users WHERE id=${userId}::uuid FOR UPDATE`; }
 private async documents(tx:Tx,userId:string,values:Partial<ProfileValues>) {
  const entries:[string,string][]=[];
  if(values.profilePhotoId) entries.push(['PROFILE_PHOTO',values.profilePhotoId]);
  for(const [kind,docId] of Object.entries(values.documents??{})) entries.push([kind,docId]);
  for(const [kind,docId] of entries) if(!await tx.document.findFirst({where:{id:docId,ownerId:userId,kind:kind as typeof documentKinds[number],uploadedAt:{not:null}}})) fail('Choose your uploaded document for each required photo.','INVALID_DOCUMENT',400);
 }
 async upload(userId:string,kindInput:unknown,bytes:Buffer) {
  const kind=z.enum([...documentKinds,'BANK_PROOF']).parse(kindInput);
  if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>5*1024*1024) fail('Choose an image smaller than 5 MB.','INVALID_IMAGE',400);
  let image:Buffer;
  try {
   const source=sharp(bytes,{limitInputPixels:20000000,animated:false}); const meta=await source.metadata();
   if(!['jpeg','png','webp'].includes(meta.format??'') || (meta.pages??1)>1 || !meta.width || !meta.height || meta.width<100 || meta.height<100) throw new Error();
   image=await source.rotate().resize({width:2400,height:2400,fit:'inside',withoutEnlargement:true}).jpeg({quality:90}).toBuffer();
  } catch { return fail('Use a readable JPG, PNG or WebP image, at least 100 × 100 pixels.','INVALID_IMAGE',400); }
  const documentId=randomUUID(),objectKey=`documents/${userId}/${documentId}`;
  await this.storage.put(objectKey,encrypt(this.config.DATA_ENCRYPTION_KEY,image,objectKey));
  const document=await this.db.document.create({data:{id:documentId,ownerId:userId,kind,objectKey,contentType:'image/jpeg',sizeBytes:image.length,sha256:createHash('sha256').update(image).digest('hex'),uploadedAt:this.now()}});
  return {id:document.id,kind:document.kind};
 }
 async image(actorId:string,isAdmin:boolean,documentId:string) {
  id.parse(documentId);
  const doc=await this.db.document.findFirst({where:{id:documentId,uploadedAt:{not:null},...(!isAdmin?{ownerId:actorId}:{})}});
  if(!doc) fail('Document not found.','NOT_FOUND',404);
  if(isAdmin) await this.audit(this.db,actorId,'DOCUMENT_VIEW','Document',doc.id);
  const bytes=decrypt(this.config.DATA_ENCRYPTION_KEY,await this.storage.get(doc.objectKey),doc.objectKey);
  return {dataUri:`data:image/jpeg;base64,${bytes.toString('base64')}`};
 }
 async view(userId:string) {
  const user=await this.db.user.findUniqueOrThrow({where:{id:userId},select:{id:true,phone:true,fullName:true,profilePhotoId:true,driver:{include:includeDriver}}});
  const d=user.driver;
  return {user:{id:user.id,phone:user.phone,fullName:user.fullName,profilePhotoId:user.profilePhotoId},driver:d?{id:d.id,status:d.status,submittedAt:d.submittedAt,rejectedAt:d.rejectedAt,canReapplyAt:d.canReapplyAt,rejectionReason:d.rejectionReason,
   cnic:d.cnicEncrypted?unseal<string>(this.config.DATA_ENCRYPTION_KEY,d.cnicEncrypted,`cnic:${userId}`):'',license:d.licenseEncrypted?unseal<string>(this.config.DATA_ENCRYPTION_KEY,d.licenseEncrypted,`license:${userId}`):'',serviceCity:d.serviceCity,serviceAreas:d.serviceAreas,vehicle:d.vehicle?{category:d.vehicle.category,make:d.vehicle.make,model:d.vehicle.model,color:d.vehicle.color,plateNumber:d.vehicle.plateNumber}:null,documents:d.documents.map(v=>v.document)}:null,serverTime:this.now()};
 }
 async passenger(userId:string,body:unknown) {
  const input=passengerRegistrationSchema.parse(body);
  return this.db.$transaction(async tx=>{
   await this.lock(tx,userId);const user=await tx.user.findUniqueOrThrow({where:{id:userId}});
   if(user.fullName) fail('Submit a profile update request to change registered information.');
   await this.documents(tx,userId,input);
   await tx.user.update({where:{id:userId},data:input});await this.audit(tx,userId,'PASSENGER_REGISTERED','User',userId);
   return {registered:true};
  });
 }
 async submit(userId:string,body:unknown) {
  const input=driverApplicationSchema.parse(body);
  return this.db.$transaction(async tx=>{
   await this.lock(tx,userId);
   const driver=await tx.driverProfile.findUniqueOrThrow({where:{userId}});const user=await tx.user.findUniqueOrThrow({where:{id:userId}});const now=this.now();
   if(driver.status==='REJECTED' && (!driver.canReapplyAt || driver.canReapplyAt>now)) throw new AppError(409,'REAPPLY_WAIT','You can reapply 24 hours after rejection.',Math.ceil(((driver.canReapplyAt?.getTime()??now.getTime())-now.getTime())/1000));
   if(driver.status!=='REJECTED' && !(driver.status==='PENDING'&&!driver.submittedAt)) fail('Your application is under review or already verified. Use a profile update request for changes.');
   if(user.fullName && user.fullName!==input.fullName) fail('Your registered name needs an admin-approved profile update.');
   await this.documents(tx,userId,input);
   await tx.user.update({where:{id:userId},data:{fullName:input.fullName,profilePhotoId:input.profilePhotoId}});
   await tx.driverProfile.update({where:{userId},data:{status:'PENDING',submittedAt:now,rejectedAt:null,canReapplyAt:null,rejectionReason:null,cnicEncrypted:seal(this.config.DATA_ENCRYPTION_KEY,input.cnic,`cnic:${userId}`),cnicLast4:input.cnic.slice(-4),licenseEncrypted:seal(this.config.DATA_ENCRYPTION_KEY,input.license,`license:${userId}`),serviceCity:input.serviceCity,serviceAreas:input.serviceAreas}});
   const vehicle=await tx.vehicle.upsert({where:{driverId:driver.id},create:{driverId:driver.id,...input.vehicle},update:input.vehicle});
   await tx.driverDocument.deleteMany({where:{driverId:driver.id}});await tx.vehicleDocument.deleteMany({where:{vehicleId:vehicle.id}});
   await tx.driverDocument.createMany({data:Object.values(input.documents).map(documentId=>({driverId:driver.id,documentId}))});
   await tx.vehicleDocument.createMany({data:[input.documents.VEHICLE_PHOTO,input.documents.VEHICLE_REGISTRATION].map(documentId=>({vehicleId:vehicle.id,documentId}))});
   await this.audit(tx,userId,'DRIVER_APPLICATION_SUBMITTED','DriverProfile',driver.id);return {status:'PENDING'};
  });
 }
 async listDrivers(query:{limit:number;cursor?:string;status?:'PENDING'|'VERIFIED'|'REJECTED'|'SUSPENDED';search?:string}) {
  const rows=await this.db.driverProfile.findMany({where:{...(query.cursor?{id:{gt:query.cursor}}:{}),...(query.status?{status:query.status}:{}),...(query.search?{user:{OR:[{fullName:{contains:query.search,mode:'insensitive'}},{phone:{contains:query.search}}]}}:{})},select:{id:true,userId:true,status:true,submittedAt:true,rejectedAt:true,canReapplyAt:true,rejectionReason:true,serviceCity:true,user:{select:{fullName:true,phone:true}}},orderBy:{id:'asc'},take:query.limit+1});
  return {items:rows.slice(0,query.limit),nextCursor:rows.length>query.limit?rows[query.limit-1].id:null,serverTime:this.now()};
 }
 async driverDetail(adminId:string,driverId:string) {
  id.parse(driverId);const d=await this.db.driverProfile.findUnique({where:{id:driverId}});if(!d) fail('Driver not found.','NOT_FOUND',404);
  await this.audit(this.db,adminId,'DRIVER_APPLICATION_VIEW','DriverProfile',driverId);
  const history=await this.db.driverVerification.findMany({where:{driverId},select:{id:true,decision:true,reason:true,reviewedById:true,createdAt:true},orderBy:{createdAt:'desc'},take:30});
  return {...await this.view(d.userId),history};
 }
 async review(adminId:string,driverId:string,body:unknown) {
  id.parse(driverId);const input=reviewSchema.parse(body);
  const found=await this.db.driverProfile.findUnique({where:{id:driverId}});if(!found) fail('Driver not found.','NOT_FOUND',404);
  return this.db.$transaction(async tx=>{
   await this.lock(tx,found.userId);const d=await tx.driverProfile.findUniqueOrThrow({where:{id:driverId},include:{...includeDriver,user:true}});
   if(adminId===d.userId) fail('Another admin must review your driver application.','SELF_REVIEW',403);
   if((d.submittedAt?.toISOString()??null)!==input.expectedSubmittedAt) fail('The application changed. Reload it before reviewing.','STALE_REVIEW');
   const allowed=input.decision==='SUSPENDED'?d.status==='VERIFIED':input.decision==='VERIFIED'?(d.status==='PENDING'&&!!d.submittedAt)||d.status==='SUSPENDED':d.status==='PENDING'&&!!d.submittedAt;
   if(!allowed) fail('This application cannot receive that decision.');
   if(input.decision==='VERIFIED' && (!d.user.profilePhotoId || !d.cnicEncrypted || !d.licenseEncrypted || !d.vehicle || !d.serviceAreas.length || !documentKinds.filter(k=>k!=='PROFILE_PHOTO').every(k=>d.documents.some(v=>v.document.kind===k)))) fail('The application is missing mandatory information.');
   const now=this.now();await tx.driverProfile.update({where:{id:driverId},data:{status:input.decision,...(input.decision==='REJECTED'?{rejectedAt:now,canReapplyAt:new Date(now.getTime()+86400000),rejectionReason:input.reason}:{rejectedAt:null,canReapplyAt:null,rejectionReason:input.decision==='SUSPENDED'?input.reason:null})}});
   if(input.decision!=='VERIFIED') await tx.driverPresence.updateMany({where:{driverId},data:{isOnline:false}});
   await tx.driverVerification.create({data:{driverId,reviewedById:adminId,decision:input.decision,reason:input.reason,snapshotEncrypted:seal(this.config.DATA_ENCRYPTION_KEY,d,`review:${driverId}`)}});
   await this.audit(tx,adminId,`DRIVER_${input.decision}`,'DriverProfile',driverId);return {status:input.decision};
  });
 }
 private async values(tx:Tx,userId:string):Promise<Partial<ProfileValues>> {
  const u=await tx.user.findUniqueOrThrow({where:{id:userId},include:{driver:{include:includeDriver}}});const d=u.driver;
  return {fullName:u.fullName??undefined,phone:u.phone??undefined,profilePhotoId:u.profilePhotoId??undefined,...(d?{cnic:d.cnicEncrypted?unseal<string>(this.config.DATA_ENCRYPTION_KEY,d.cnicEncrypted,`cnic:${userId}`):undefined,license:d.licenseEncrypted?unseal<string>(this.config.DATA_ENCRYPTION_KEY,d.licenseEncrypted,`license:${userId}`):undefined,serviceCity:d.serviceCity??undefined,serviceAreas:d.serviceAreas,vehicle:d.vehicle?{category:d.vehicle.category,make:d.vehicle.make,model:d.vehicle.model,color:d.vehicle.color,plateNumber:d.vehicle.plateNumber}:undefined,documents:Object.fromEntries(d.documents.map(v=>[v.document.kind,v.document.id])) as ProfileValues['documents']}: {})};
 }
 async requestChanges(userId:string,body:unknown) {
  const input=profileChangeSchema.parse(body);
  const result=await this.db.$transaction(async tx=>{
   await this.lock(tx,userId);
   const user=await tx.user.findUniqueOrThrow({where:{id:userId}});
   if(!user.fullName) fail('Complete registration before requesting a profile change.');
   if(!user.roles.includes('DRIVER') && Object.keys(input.changes).some(k=>!['fullName','phone','profilePhotoId'].includes(k))) fail('Driver fields are only available to drivers.','FORBIDDEN',403);
   if(await tx.profileUpdateRequest.findFirst({where:{userId,status:'PENDING'}})) fail('Wait for your pending profile request to be reviewed.');
   await this.documents(tx,userId,input.changes);
   const current=await this.values(tx,userId);const fields=Object.keys(input.changes) as (keyof ProfileValues)[];
   if(fields.every(k=>isDeepStrictEqual(current[k],input.changes[k]))) fail('Choose a new value.','NO_CHANGES',400);
   if(input.changes.phone) {
    if(!input.phoneProof) fail('Verify the new phone number before submitting.','PHONE_PROOF_REQUIRED',400);
    const {challengeId,code}=input.phoneProof;
    await tx.$queryRaw`SELECT id FROM otp_challenges WHERE id=${challengeId}::uuid FOR UPDATE`;
    const otp=await tx.otpChallenge.findUnique({where:{id:challengeId}});const now=this.now();
    if(!otp || otp.phone!==input.changes.phone || otp.requestedRole==='ADMIN' || !otp.eligible || otp.consumedAt || otp.invalidatedAt || otp.expiresAt<=now || otp.attempts>=this.config.OTP_MAX_ATTEMPTS) return null;
    if(!equalHash(otp.codeHash,otpDigest(this.config,otp.id,otp.phone,code))) {await tx.otpChallenge.update({where:{id:otp.id},data:{attempts:{increment:1}}});return null;}
    if(await tx.user.findUnique({where:{phone:input.changes.phone}})) fail('The new phone cannot be used.','PHONE_UNAVAILABLE',409);
    await tx.otpChallenge.update({where:{id:otp.id},data:{consumedAt:now}});
   }
   const requestId=randomUUID();await tx.profileUpdateRequest.create({data:{id:requestId,userId,fields,oldValuesEncrypted:seal(this.config.DATA_ENCRYPTION_KEY,Object.fromEntries(fields.map(k=>[k,current[k]??null])),`old:${requestId}`),newValuesEncrypted:seal(this.config.DATA_ENCRYPTION_KEY,input.changes,`new:${requestId}`)}});
   await this.audit(tx,userId,'PROFILE_CHANGE_REQUESTED','ProfileUpdateRequest',requestId);return {id:requestId,status:'PENDING'};
  });
  if(!result) throw invalidOtp();return result;
 }
 async requests(actorId:string,isAdmin:boolean,query:{limit:number;cursor?:string;status?:'PENDING'|'APPROVED'|'REJECTED'}) {
  const rows=await this.db.profileUpdateRequest.findMany({where:{...(!isAdmin?{userId:actorId}:{}),...(query.cursor?{id:{gt:query.cursor}}:{}),...(query.status?{status:query.status}:{})},include:{user:{select:{fullName:true,phone:true}},reviewer:{select:{fullName:true}}},orderBy:{id:'asc'},take:query.limit+1});
  if(isAdmin) await this.audit(this.db,actorId,'PROFILE_REQUESTS_VIEW','ProfileUpdateRequest','list');
  return {items:rows.slice(0,query.limit).map(({oldValuesEncrypted,newValuesEncrypted,...v})=>({...v,oldValues:unseal(this.config.DATA_ENCRYPTION_KEY,oldValuesEncrypted,`old:${v.id}`),newValues:unseal(this.config.DATA_ENCRYPTION_KEY,newValuesEncrypted,`new:${v.id}`)})),nextCursor:rows.length>query.limit?rows[query.limit-1].id:null};
 }
 async reviewChanges(adminId:string,requestId:string,body:unknown) {
  id.parse(requestId);const input=profileReviewSchema.parse(body);
  const request=await this.db.profileUpdateRequest.findUnique({where:{id:requestId}});if(!request) fail('Request not found.','NOT_FOUND',404);
  return this.db.$transaction(async tx=>{
   await this.lock(tx,request.userId);const req=await tx.profileUpdateRequest.findUniqueOrThrow({where:{id:requestId}});if(req.status!=='PENDING') fail('This request has already been reviewed.');
   if(adminId===req.userId) fail('Another admin must review your profile request.','SELF_REVIEW',403);
   const changes=unseal<Partial<ProfileValues>>(this.config.DATA_ENCRYPTION_KEY,req.newValuesEncrypted,`new:${req.id}`);
   if(input.decision==='APPROVED') {
    const current=await this.values(tx,req.userId);const old=unseal<Record<string,unknown>>(this.config.DATA_ENCRYPTION_KEY,req.oldValuesEncrypted,`old:${req.id}`);
    for(const field of req.fields as (keyof ProfileValues)[]) if(!isDeepStrictEqual(current[field]??null,old[field])) fail('The profile changed since submission. Reject this request and ask for a new one.','STALE_PROFILE');
    await this.documents(tx,req.userId,changes);
    await tx.user.update({where:{id:req.userId},data:{fullName:changes.fullName,phone:changes.phone,profilePhotoId:changes.profilePhotoId,...(changes.phone?{phoneVerifiedAt:this.now()}:{})}});
    if(changes.phone) await tx.authSession.updateMany({where:{userId:req.userId,revokedAt:null},data:{revokedAt:this.now()}});
    const d=await tx.driverProfile.findUnique({where:{userId:req.userId}});
    if(d && Object.keys(changes).some(k=>!['fullName','phone'].includes(k))) {
     if(d.status==='SUSPENDED') fail('Resolve the suspension before approving driver information.');
     if(d.status==='REJECTED' && d.canReapplyAt && d.canReapplyAt>this.now()) fail('The 24-hour reapply period must finish before driver information can be resubmitted.','REAPPLY_WAIT');
     const reverify=!!d.submittedAt;
     await tx.driverProfile.update({where:{id:d.id},data:{...(changes.cnic?{cnicEncrypted:seal(this.config.DATA_ENCRYPTION_KEY,changes.cnic,`cnic:${req.userId}`),cnicLast4:changes.cnic.slice(-4)}:{}),...(changes.license?{licenseEncrypted:seal(this.config.DATA_ENCRYPTION_KEY,changes.license,`license:${req.userId}`)}:{}),serviceCity:changes.serviceCity,serviceAreas:changes.serviceAreas,...(reverify?{status:'PENDING',submittedAt:this.now(),rejectedAt:null,canReapplyAt:null,rejectionReason:null}:{})}});
     if(reverify) await tx.driverPresence.updateMany({where:{driverId:d.id},data:{isOnline:false}});
     if(changes.vehicle) await tx.vehicle.upsert({where:{driverId:d.id},create:{driverId:d.id,...changes.vehicle},update:changes.vehicle});
     if(changes.documents) {
      await tx.driverDocument.deleteMany({where:{driverId:d.id}});await tx.driverDocument.createMany({data:Object.values(changes.documents).map(documentId=>({driverId:d.id,documentId}))});
      const vehicle=await tx.vehicle.findUnique({where:{driverId:d.id}});if(vehicle) {await tx.vehicleDocument.deleteMany({where:{vehicleId:vehicle.id}});await tx.vehicleDocument.createMany({data:[changes.documents.VEHICLE_PHOTO,changes.documents.VEHICLE_REGISTRATION].map(documentId=>({vehicleId:vehicle.id,documentId}))});}
     }
    }
   }
   await tx.profileUpdateRequest.update({where:{id:requestId},data:{status:input.decision,reviewedAt:this.now(),reviewedById:adminId,reviewNote:input.reason}});
   await this.audit(tx,adminId,`PROFILE_CHANGE_${input.decision}`,'ProfileUpdateRequest',requestId);return {status:input.decision};
  });
 }
}
