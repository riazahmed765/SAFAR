import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import request from 'supertest';
import pino from 'pino';
import sharp from 'sharp';
import {documentKinds,driverApplicationSchema,countdownText,reapplySeconds} from '@safar/shared';
import {createTestDatabase,testConfig,TestRateLimiter} from './helpers.js';
import {RegistrationService} from '../src/registration-service.js';
import {AuthService} from '../src/auth-service.js';
import {MockOtpProvider} from '../src/otp-provider.js';
import {createApp} from '../src/app.js';
import {decrypt,encrypt} from '../src/encryption.js';
import type {ObjectStorage} from '../src/storage.js';
let f:Awaited<ReturnType<typeof createTestDatabase>>,service:RegistrationService,auth:AuthService,app:ReturnType<typeof createApp>,bytes:Buffer,now:Date;
let driverId:string,adminId:string,otherId:string;
let files:Map<string,Buffer>;
beforeAll(async()=>{f=await createTestDatabase();bytes=await sharp({create:{width:200,height:200,channels:3,background:'#189466'}}).png().toBuffer();});
afterAll(async()=>{await f?.close();});
beforeEach(async()=>{
 await f.db.$executeRawUnsafe('TRUNCATE users,otp_challenges CASCADE');now=new Date();files=new Map();
 const storage:ObjectStorage={async put(key,b){files.set(key,b);},async get(key){return files.get(key)!;}};
 service=new RegistrationService(f.db,testConfig(f.url),storage,()=>now);
 auth=new AuthService(f.db,testConfig(f.url),new TestRateLimiter(),new MockOtpProvider());app=createApp(auth,pino({level:'silent'}),async()=> 'PONG',service);
 const driver=await f.db.user.create({data:{phone:'+923000000011',roles:['DRIVER'],phoneVerifiedAt:now,driver:{create:{}}}});driverId=driver.id;
 adminId=(await f.db.user.create({data:{phone:'+923000000012',roles:['ADMIN'],fullName:'Test Admin',phoneVerifiedAt:now}})).id;
 otherId=(await f.db.user.create({data:{phone:'+923000000013',roles:['PASSENGER'],phoneVerifiedAt:now}})).id;
});
async function application(userId=driverId){
 const docs:Record<string,string>={};for(const kind of documentKinds) docs[kind]=(await service.upload(userId,kind,bytes)).id;
 return driverApplicationSchema.parse({fullName:'Test Driver',cnic:'1234512345671',license:'LICENSE-TEST',serviceCity:'Islamabad',serviceAreas:['F-7','Blue Area'],profilePhotoId:docs.PROFILE_PHOTO,documents:Object.fromEntries(documentKinds.filter(k=>k!=='PROFILE_PHOTO').map(k=>[k,docs[k]])),vehicle:{category:'MINI',make:'Suzuki',model:'Alto',color:'White',plateNumber:'TEST-101'}});
}
async function review(decision:'REJECTED'|'VERIFIED'|'SUSPENDED',reason?:string){const d=await f.db.driverProfile.findUniqueOrThrow({where:{userId:driverId}});return service.review(adminId,d.id,{decision,reason,expectedSubmittedAt:d.submittedAt?.toISOString()??null});}
async function access(phone:string,role:'DRIVER'|'PASSENGER'|'ADMIN') {const challenge=await auth.requestOtp({phone,role,locale:'en',client:'NATIVE'},'test');return auth.verifyOtp(challenge.challengeId,challenge.developmentCode!,'test');}

describe('driver verification and profile approval',()=>{
 it('encrypts and re-encodes private images, denies another passenger and audits admin reads',async()=>{
  const doc=await service.upload(driverId,'CNIC_FRONT',bytes);const stored=await f.db.document.findUniqueOrThrow({where:{id:doc.id}});
  expect(files.get(stored.objectKey)!.equals(bytes)).toBe(false);expect((await service.image(driverId,false,doc.id)).dataUri).toMatch(/^data:image\/jpeg;base64,/);
  await expect(service.image(otherId,false,doc.id)).rejects.toMatchObject({status:404});await service.image(adminId,true,doc.id);
  expect(await f.db.auditLog.count({where:{action:'DOCUMENT_VIEW'}})).toBe(1);
  const encrypted=files.get(stored.objectKey)!;expect(()=>decrypt(testConfig(f.url).DATA_ENCRYPTION_KEY,encrypted,'wrong-owner')).toThrow();
  await expect(f.db.document.update({where:{id:doc.id},data:{ownerId:otherId}})).rejects.toThrow();
 });
 it('rejects forged content, tiny images, wrong kinds and files over 5 MB',async()=>{
  await expect(service.upload(driverId,'CNIC_FRONT',Buffer.from('<svg>fake</svg>'))).rejects.toMatchObject({code:'INVALID_IMAGE'});
  const tiny=await sharp({create:{width:10,height:10,channels:3,background:'#fff'}}).png().toBuffer();
  await expect(service.upload(driverId,'CNIC_FRONT',tiny)).rejects.toMatchObject({code:'INVALID_IMAGE'});
  await expect(service.upload(driverId,'CNIC_FRONT',Buffer.alloc(5*1024*1024+1))).rejects.toMatchObject({status:400});
  await expect(service.upload(driverId,'UNKNOWN_KIND',bytes)).rejects.toThrow();
 });
 it('requires all documents, owned by the applicant; submission encrypts CNIC and blocks direct edits',async()=>{
  const input=await application();const stolen=await service.upload(otherId,'CNIC_FRONT',bytes);
  await expect(service.submit(driverId,{...input,documents:{...input.documents,CNIC_FRONT:stolen.id}})).rejects.toMatchObject({code:'INVALID_DOCUMENT'});
  await expect(service.submit(driverId,{...input,profilePhotoId:undefined})).rejects.toThrow();
  await service.submit(driverId,input);const d=await f.db.driverProfile.findUniqueOrThrow({where:{userId:driverId}});
  expect(d.cnicEncrypted).not.toContain(input.cnic);expect(d.cnicLast4).toBe('5671');expect(d.status).toBe('PENDING');expect(d.submittedAt).not.toBeNull();
  await expect(service.submit(driverId,input)).rejects.toMatchObject({status:409});expect((await service.view(driverId)).driver?.documents).toHaveLength(5);
 });
 it('requires rejection reason, exposes it and enforces exactly 24 hours server-side',async()=>{
  const input=await application();await service.submit(driverId,input);
  await expect(review('REJECTED')).rejects.toThrow();await review('REJECTED','CNIC photo is blurred');
  const state=await service.view(driverId);expect(state.driver?.rejectionReason).toBe('CNIC photo is blurred');
  expect(reapplySeconds(state.driver!.canReapplyAt!.toISOString(),now.getTime())).toBe(86400);
  now=new Date(now.getTime()+86400000-1);await expect(service.submit(driverId,input)).rejects.toMatchObject({code:'REAPPLY_WAIT'});
  now=new Date(now.getTime()+1);await service.submit(driverId,input);expect((await service.view(driverId)).driver?.status).toBe('PENDING');
  expect(await f.db.driverVerification.count()).toBe(1);
 });
 it('prevents stale/racing decisions and requires another admin for self-review',async()=>{
  await service.submit(driverId,await application());const d=(await service.view(driverId)).driver!;
  await expect(service.review(adminId,d.id,{decision:'VERIFIED',expectedSubmittedAt:new Date(0).toISOString()})).rejects.toMatchObject({code:'STALE_REVIEW'});
  await expect(service.review(driverId,d.id,{decision:'VERIFIED',expectedSubmittedAt:d.submittedAt!.toISOString()})).rejects.toMatchObject({code:'SELF_REVIEW'});
  const results=await Promise.allSettled([review('VERIFIED'),review('REJECTED','Bad document')]);expect(results.filter(v=>v.status==='fulfilled')).toHaveLength(1);
  expect(await f.db.driverVerification.count()).toBe(1);
 });
 it('enforces VERIFIED and SUSPENDED gates through the actual API',async()=>{
  const user=await access('+923000000011','DRIVER');const header=`Bearer ${user.accessToken}`;
  expect((await request(app).get('/v1/driver/eligibility').set('Authorization',header)).status).toBe(403);
  await service.submit(driverId,await application());await review('VERIFIED');
  expect((await request(app).get('/v1/driver/eligibility').set('Authorization',header)).status).toBe(200);
  await review('SUSPENDED','Document requires investigation');
  expect((await request(app).get('/v1/driver/eligibility').set('Authorization',header)).status).toBe(403);
  expect((await request(app).get('/v1/admin/drivers').set('Authorization',header)).status).toBe(403);
  expect((await request(app).post('/v1/registration/driver').set('Authorization',header).send(await application())).status).toBe(409);
  await review('VERIFIED','Investigation resolved');
  expect((await request(app).get('/v1/driver/eligibility').set('Authorization',header)).status).toBe(200);
 });
 it('allows passenger registration without a photo, then only approved profile requests change values',async()=>{
  await service.passenger(otherId,{fullName:'Passenger One'});
  await expect(service.passenger(otherId,{fullName:'Bypass'})).rejects.toMatchObject({status:409});
  const req=await service.requestChanges(otherId,{changes:{fullName:'Passenger Two'}});
  expect((await f.db.user.findUniqueOrThrow({where:{id:otherId}})).fullName).toBe('Passenger One');
  await expect(service.requestChanges(otherId,{changes:{fullName:'Another'}})).rejects.toMatchObject({status:409});
  await service.reviewChanges(adminId,req.id,{decision:'APPROVED'});
  expect((await f.db.user.findUniqueOrThrow({where:{id:otherId}})).fullName).toBe('Passenger Two');
  const history=await service.requests(otherId,false,{limit:25});expect(history.items[0]).toMatchObject({oldValues:{fullName:'Passenger One'},newValues:{fullName:'Passenger Two'},reviewedById:adminId,status:'APPROVED'});
  await expect(service.reviewChanges(adminId,req.id,{decision:'APPROVED'})).rejects.toMatchObject({status:409});
  await expect(f.db.profileUpdateRequest.update({where:{id:req.id},data:{reviewNote:'Rewrite'}})).rejects.toThrow();
  expect((await service.requests(driverId,false,{limit:25})).items).toHaveLength(0);
 });
 it('rejection requires a note, does not alter the profile, and permits a new request',async()=>{
  await service.passenger(otherId,{fullName:'Passenger One'});const req=await service.requestChanges(otherId,{changes:{fullName:'Bad Name'}});
  await expect(service.reviewChanges(adminId,req.id,{decision:'REJECTED'})).rejects.toThrow();
  await service.reviewChanges(adminId,req.id,{decision:'REJECTED',reason:'Supply matching evidence'});
  expect((await f.db.user.findUniqueOrThrow({where:{id:otherId}})).fullName).toBe('Passenger One');
  await expect(service.requestChanges(otherId,{changes:{fullName:'Correct Name'}})).resolves.toMatchObject({status:'PENDING'});
 });
 it('approved driver vehicle/document changes return the driver to pending verification',async()=>{
  const input=await application();await service.submit(driverId,input);await review('VERIFIED');
  const req=await service.requestChanges(driverId,{changes:{vehicle:{...input.vehicle,color:'Blue'}}});
  await service.reviewChanges(adminId,req.id,{decision:'APPROVED'});
  expect((await service.view(driverId)).driver).toMatchObject({status:'PENDING',vehicle:{color:'Blue'}});
 });
 it('does not bypass the reapply wait through a profile change approval',async()=>{
  const input=await application();await service.submit(driverId,input);await review('REJECTED','Document is blurred');
  const req=await service.requestChanges(driverId,{changes:{vehicle:{...input.vehicle,color:'Blue'}}});
  await expect(service.reviewChanges(adminId,req.id,{decision:'APPROVED'})).rejects.toMatchObject({code:'REAPPLY_WAIT'});
  expect((await service.view(driverId)).driver?.status).toBe('REJECTED');
 });
 it('phone changes require OTP possession, consume the proof, and revoke old sessions on approval',async()=>{
  await service.passenger(otherId,{fullName:'Passenger One'});const old=await access('+923000000013','PASSENGER');const phone='+923000000099';
  await expect(service.requestChanges(otherId,{changes:{phone}})).rejects.toMatchObject({code:'PHONE_PROOF_REQUIRED'});
  const otp=await auth.requestOtp({phone,role:'PASSENGER',locale:'en',client:'NATIVE'},'test');
  await expect(service.requestChanges(otherId,{changes:{phone},phoneProof:{challengeId:otp.challengeId,code:otp.developmentCode==='000000'?'111111':'000000'}})).rejects.toMatchObject({status:400});
  const req=await service.requestChanges(otherId,{changes:{phone},phoneProof:{challengeId:otp.challengeId,code:otp.developmentCode}});
  await expect(auth.verifyOtp(otp.challengeId,otp.developmentCode!,'test')).rejects.toMatchObject({status:400});
  await service.reviewChanges(adminId,req.id,{decision:'APPROVED'});
  expect((await f.db.user.findUniqueOrThrow({where:{id:otherId}})).phone).toBe(phone);await expect(auth.authenticate(old.accessToken)).rejects.toMatchObject({status:401});
 });
 it('serves authenticated upload/review endpoints with pagination and rejects unsupported media',async()=>{
  const token=(await access('+923000000011','DRIVER')).accessToken;const header=`Bearer ${token}`;
  const upload=await request(app).post('/v1/documents/CNIC_FRONT').set('Authorization',header).set('Content-Type','image/png').send(bytes);expect(upload.status).toBe(201);
  expect((await request(app).get(`/v1/documents/${upload.body.id}`).set('Authorization',header)).status).toBe(200);
  expect((await request(app).post('/v1/documents/CNIC_FRONT').set('Authorization',header).set('Content-Type','text/plain').send('bad')).status).toBe(400);
  expect((await request(app).get('/v1/admin/drivers')).status).toBe(401);
  const admin=(await access('+923000000012','ADMIN')).accessToken;
  expect((await request(app).get('/v1/admin/drivers?limit=1&status=PENDING').set('Authorization',`Bearer ${admin}`)).body.items).toHaveLength(1);
  expect((await request(app).get('/v1/admin/drivers?limit=1000').set('Authorization',`Bearer ${admin}`)).status).toBe(400);
 });
 it('shows a countdown derived from server time with a zero boundary',()=>{
  const end=new Date(now.getTime()+86400000).toISOString();expect(countdownText(reapplySeconds(end,now.getTime()))).toBe('24:00:00');expect(reapplySeconds(end,Date.parse(end)-1)).toBe(1);expect(reapplySeconds(end,Date.parse(end))).toBe(0);
  const key=testConfig(f.url).DATA_ENCRYPTION_KEY;const value=encrypt(key,Buffer.from('private'),'doc');value[15]^=1;expect(()=>decrypt(key,value,'doc')).toThrow();
 });
 it('keeps admin and driver browser sessions separate on the same API host',async()=>{
  async function webLogin(phone:string,role:string,client:string){const otp=await request(app).post('/v1/auth/otp/request').send({phone,role,client});return request(app).post('/v1/auth/otp/verify').send({challengeId:otp.body.challengeId,code:otp.body.developmentCode});}
  const driver=await webLogin('+923000000011','DRIVER','WEB');const admin=await webLogin('+923000000012','ADMIN','ADMIN_WEB');
  expect(driver.status).toBe(200);expect(admin.status).toBe(200);
  const driverCookie=driver.headers['set-cookie'][0].split(';')[0],adminCookie=admin.headers['set-cookie'][0].split(';')[0];
  expect(driverCookie).toMatch(/^safar_refresh=/);expect(adminCookie).toMatch(/^safar_admin_refresh=/);
  const cookies=`${driverCookie}; ${adminCookie}`;
  const restoredDriver=await request(app).post('/v1/auth/refresh').set('Origin','http://localhost:8081').set('Cookie',cookies).send({});
  const restoredAdmin=await request(app).post('/v1/auth/refresh').set('Origin','http://localhost:3000').set('X-Safar-Client','admin').set('Cookie',cookies).send({});
  expect(restoredDriver.body.user.id).toBe(driverId);expect(restoredAdmin.body.user.id).toBe(adminId);
  const freshAdmin=restoredAdmin.headers['set-cookie'][0].split(';')[0];
  await request(app).post('/v1/auth/logout').set('Origin','http://localhost:3000').set('X-Safar-Client','admin').set('Cookie',freshAdmin).send({});
  expect((await request(app).get('/v1/me').set('Authorization',`Bearer ${restoredDriver.body.accessToken}`)).status).toBe(200);
 });
});
