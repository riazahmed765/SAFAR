import {z} from 'zod';
import {vehicleSchema} from '@safar/shared';
import type {RegistrationService} from './registration-service.js';
import {verifyMember} from './member-identity.js';
import {seal} from './encryption.js';
import {AppError} from './errors.js';
import {isDeepStrictEqual} from 'node:util';

const sourceSchema=z.object({id:z.uuid(),user_id:z.uuid(),status:z.literal('approved'),full_name:z.string().trim().min(2).max(100),national_id:z.string().regex(/^\d{13}$/),license_number:z.string().trim().min(3).max(60),vehicle_type:z.string(),vehicle_make:z.string(),vehicle_model:z.string(),vehicle_color:z.string(),plate_number:z.string(),service_city:z.string().trim().min(2).max(100),service_areas:z.array(z.string().min(1).max(80)).min(1).max(20),driver_photo_path:z.string().min(1).max(512),cnic_front_path:z.string().min(1).max(512),cnic_back_path:z.string().min(1).max(512),license_photo_path:z.string().min(1).max(512),reviewed_at:z.iso.datetime({offset:true}),reviewed_by:z.uuid(),created_at:z.iso.datetime({offset:true})});
const categories:Record<string,'BIKE'|'MINI'|'CAR_AC'|'CARGO'|'RENT_A_CAR'>={bike:'BIKE',motorcycle:'BIKE',mini:'MINI',car:'CAR_AC',car_ac:'CAR_AC',cargo:'CARGO',rickshaw:'CARGO',rent_a_car:'RENT_A_CAR'};

export async function syncExistingDriverApproval(registration:RegistrationService,userId:string,accessToken:string){
 const {db,config}=registration;
 const candidate=await db.user.findUniqueOrThrow({where:{id:userId},include:{driver:{include:{vehicle:true,documents:true,reviews:true}}}});
 if(!candidate.roles.includes('DRIVER')||!candidate.supabaseUserId||candidate.status!=='ACTIVE')throw new AppError(403,'FORBIDDEN','An active linked driver account is required.');
 const d=candidate.driver;
 // Only an empty linking placeholder can inherit a protected existing approval.
 // Submitted applications, reviews, rejections and suspensions are never replaced.
 if(!d||d.status!=='PENDING'||d.submittedAt||d.cnicEncrypted||d.licenseEncrypted||d.vehicle||d.documents.length||d.reviews.length)return {synced:false,status:d?.status||null};
 const proof=await verifyMember(config,accessToken);
 if(proof.id!==candidate.supabaseUserId||proof.email!==candidate.email)throw new AppError(403,'IDENTITY_CONFLICT','The approval must belong to this linked email account.');
 const headers={apikey:config.SUPABASE_PUBLISHABLE_KEY!,Authorization:`Bearer ${accessToken}`};
 const url=new URL('/rest/v1/driver_applications',config.SUPABASE_URL);
 url.searchParams.set('user_id',`eq.${proof.id}`);url.searchParams.set('select','*');url.searchParams.set('limit','2');
 const response=await fetch(url,{headers,signal:AbortSignal.timeout(15000),redirect:'error'});
 if(!response.ok)throw new AppError(503,'APPROVAL_SOURCE_UNAVAILABLE','Could not check the existing driver approval. Try again.');
 const rows=z.array(z.object({user_id:z.uuid(),status:z.string()}).passthrough()).parse(await response.json());
 if(rows.length===0)return {synced:false,status:'PENDING',sourceStatus:'NOT_SUBMITTED'};
 if(rows.length!==1||rows[0].user_id!==proof.id)throw new AppError(409,'IDENTITY_CONFLICT','The approval does not match this account.');
 if(rows[0].status!=='approved')return {synced:false,status:'PENDING',sourceStatus:rows[0].status.toUpperCase()};
 const parsed=sourceSchema.safeParse(rows[0]);
 if(!parsed.success)throw new AppError(409,'APPROVAL_REVIEW_REQUIRED','The existing approval is missing review details or documents. Ask the administrator to check it.');
 const source=parsed.data,category=categories[source.vehicle_type];
 if(!category||new Date(source.reviewed_at).getTime()>Date.now()+300000)throw new AppError(409,'APPROVAL_REVIEW_REQUIRED','The existing approval needs an administrator check.');
 const vehicle=vehicleSchema.parse({category,make:source.vehicle_make,model:source.vehicle_model,color:source.vehicle_color,plateNumber:source.plate_number});
 if(await db.vehicle.findFirst({where:{plateNumber:vehicle.plateNumber,driverId:{not:d.id}}}))throw new AppError(409,'VEHICLE_CONFLICT','This vehicle belongs to another driver record. Ask the administrator to check the accounts.');
 const paths=[['PROFILE_PHOTO',source.driver_photo_path],['CNIC_FRONT',source.cnic_front_path],['CNIC_BACK',source.cnic_back_path],['DRIVING_LICENSE',source.license_photo_path]] as const;
 const documents:{id:string;kind:string}[]=[];
 for(const [kind,path] of paths){
  const segments=path.split('/');
  if(segments[0]!==proof.id||segments.some(v=>!v||v==='.'||v==='..'||v.includes('\\')))throw new AppError(409,'INVALID_DOCUMENT','An approval document is outside this account.');
  const imageUrl=new URL(`/storage/v1/object/safar-driver-verification/${segments.map(encodeURIComponent).join('/')}`,config.SUPABASE_URL);
  const image=await fetch(imageUrl,{headers,signal:AbortSignal.timeout(20000),redirect:'error'});
  if(!image.ok||Number(image.headers.get('content-length')||0)>5*1024*1024)throw new AppError(409,'INVALID_DOCUMENT','An approved photo could not be copied. Ask the administrator to check it.');
  const reader=image.body?.getReader();if(!reader)throw new AppError(409,'INVALID_DOCUMENT','The approved photo is unavailable.');
  let size=0;const chunks:Uint8Array[]=[];
  while(true){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.length;if(size>5*1024*1024){await reader.cancel();throw new AppError(409,'INVALID_DOCUMENT','An approved photo exceeds 5 MB.');}chunks.push(chunk.value);}
  documents.push(await registration.upload(userId,kind,Buffer.concat(chunks)));
 }
 // Photo transfer can take time. Refuse a source review changed/revoked meanwhile.
 const latest=await fetch(url,{headers,signal:AbortSignal.timeout(15000),redirect:'error'});
 const latestRows=latest.ok?z.array(sourceSchema).safeParse(await latest.json()):null;
 if(!latestRows?.success||latestRows.data.length!==1||!isDeepStrictEqual(latestRows.data[0],source))throw new AppError(409,'STALE_APPROVAL','The existing approval changed during synchronization. Refresh and ask the administrator to check it.');
 return db.$transaction(async tx=>{
  await tx.$queryRaw`SELECT id FROM users WHERE id=${userId}::uuid FOR UPDATE`;
  const current=await tx.driverProfile.findUniqueOrThrow({where:{userId},include:{vehicle:true,documents:true,reviews:true,user:true}});
  if(current.status!=='PENDING'||current.submittedAt||current.cnicEncrypted||current.licenseEncrypted||current.vehicle||current.documents.length||current.reviews.length)return {synced:false,status:current.status};
  if(current.user.status!=='ACTIVE'||current.user.supabaseUserId!==proof.id||current.user.email!==proof.email)throw new AppError(403,'IDENTITY_CONFLICT','The linked account changed during synchronization.');
  const photo=documents.find(doc=>doc.kind==='PROFILE_PHOTO')!;
  await tx.user.update({where:{id:userId},data:{fullName:current.user.fullName||proof.displayName||source.full_name,profilePhotoId:current.user.profilePhotoId||photo.id}});
  await tx.driverProfile.update({where:{userId},data:{status:'VERIFIED',submittedAt:new Date(source.created_at),cnicEncrypted:seal(config.DATA_ENCRYPTION_KEY,source.national_id,`cnic:${userId}`),cnicLast4:source.national_id.slice(-4),licenseEncrypted:seal(config.DATA_ENCRYPTION_KEY,source.license_number,`license:${userId}`),serviceCity:source.service_city,serviceAreas:source.service_areas}});
  await tx.vehicle.create({data:{driverId:current.id,...vehicle}});
  await tx.driverDocument.createMany({data:documents.filter(doc=>doc.kind!=='PROFILE_PHOTO').map(doc=>({driverId:current.id,documentId:doc.id}))});
  const reviewer=await tx.user.findFirst({where:{supabaseUserId:source.reviewed_by,roles:{has:'ADMIN'}}});
  if(reviewer)await tx.driverVerification.create({data:{driverId:current.id,reviewedById:reviewer.id,decision:'VERIFIED',reason:'Existing SAFAR approval transferred to the linked account.',createdAt:new Date(source.reviewed_at),snapshotEncrypted:seal(config.DATA_ENCRYPTION_KEY,source,`review:${current.id}`)}});
  await tx.auditLog.create({data:{actorId:userId,action:'EXISTING_DRIVER_APPROVAL_SYNCED',entityType:'DriverProfile',entityId:current.id,metadata:{sourceApplicationId:source.id,sourceReviewerId:source.reviewed_by,sourceReviewedAt:source.reviewed_at,sourceDocuments:documents.length,sourceApprovalEncrypted:seal(config.DATA_ENCRYPTION_KEY,source,`approval-sync:${current.id}`)}}});
  return {synced:true,status:'VERIFIED'};
 },{timeout:15000});
}
