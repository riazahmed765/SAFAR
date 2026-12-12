import {beforeAll,beforeEach,afterAll,afterEach,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {createTestDatabase,testConfig} from './helpers.js';
import {RegistrationService} from '../src/registration-service.js';
import {FinanceService} from '../src/finance-service.js';
import {syncExistingDriverApproval} from '../src/existing-driver-approval.js';
import {unseal} from '../src/encryption.js';
let fixture:Awaited<ReturnType<typeof createTestDatabase>>,registration:RegistrationService,userId:string,identity:string,token:string,bytes:Buffer,source:Record<string,unknown>,fetchMock:ReturnType<typeof vi.fn>;
beforeAll(async()=>{fixture=await createTestDatabase();bytes=await sharp({create:{width:200,height:200,channels:3,background:'#189466'}}).png().toBuffer();});
afterAll(async()=>{await fixture?.close();});afterEach(()=>vi.unstubAllGlobals());
beforeEach(async()=>{
 await fixture.db.$executeRawUnsafe('TRUNCATE users CASCADE');identity=randomUUID();
 const config={...testConfig(fixture.url),SUPABASE_URL:'https://synthetic.example.test',SUPABASE_PUBLISHABLE_KEY:'synthetic-public-key'};
 const files=new Map<string,Buffer>();registration=new RegistrationService(fixture.db,config,{async put(key,data){files.set(key,data);},async get(key){return files.get(key)!;}});
 const user=await fixture.db.user.create({data:{phone:'+923000000081',email:'driver@example.test',supabaseUserId:identity,roles:['DRIVER'],driver:{create:{commissionOverrideBps:850}},wallet:{create:{}}}});userId=user.id;
 token=Buffer.from(JSON.stringify({alg:'HS256'})).toString('base64url')+'.'+Buffer.from(JSON.stringify({sub:identity,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url')+'.synthetic-test-signature';
 source={id:randomUUID(),user_id:identity,status:'approved',full_name:'Existing Driver',national_id:'1234512345671',license_number:'LICENSE-TEST',vehicle_type:'mini',vehicle_make:'Suzuki',vehicle_model:'Alto',vehicle_color:'White',plate_number:'TEST-110',service_city:'Rawalpindi',service_areas:['Saddar'],driver_photo_path:`${identity}/driver.jpg`,cnic_front_path:`${identity}/cnic-front.jpg`,cnic_back_path:`${identity}/cnic-back.jpg`,license_photo_path:`${identity}/license.jpg`,reviewed_at:new Date(Date.now()-60000).toISOString(),reviewed_by:randomUUID(),created_at:new Date(Date.now()-120000).toISOString()};
 fetchMock=vi.fn(async(input:string|URL)=>{
  const url=new URL(String(input));if(url.pathname==='/auth/v1/user')return new Response(JSON.stringify({id:identity,email:'driver@example.test',email_confirmed_at:new Date().toISOString(),user_metadata:{status:'VERIFIED',is_admin:true,safar_profile_name:'Umer Khan'}}));
  if(url.pathname==='/rest/v1/driver_applications')return new Response(JSON.stringify([source]));
  if(url.pathname.startsWith('/storage/v1/object/'))return new Response(new Uint8Array(bytes));
  return new Response('{}',{status:404});
 });vi.stubGlobal('fetch',fetchMock);
});
it('transfers the exact protected approval with encrypted documents and preserves wallet/commission',async()=>{
 const wallet=await fixture.db.wallet.findUniqueOrThrow({where:{userId}});
 expect(await syncExistingDriverApproval(registration,userId,token)).toEqual({synced:true,status:'VERIFIED'});
 const user=await fixture.db.user.findUniqueOrThrow({where:{id:userId},include:{driver:{include:{vehicle:true,documents:true}},wallet:true}});
 expect(user.roles).toEqual(['DRIVER']);expect(user.driver?.status).toBe('VERIFIED');expect(user.fullName).toBe('Umer Khan');expect(user.profilePhotoId).toBeTruthy();
 expect(user.driver?.vehicle?.category).toBe('MINI');expect(user.driver?.documents).toHaveLength(3);expect(user.driver?.commissionOverrideBps).toBe(850);
 expect(user.wallet?.id).toBe(wallet.id);expect(user.wallet?.balancePaise).toBe(wallet.balancePaise);
 expect(unseal(registration.config.DATA_ENCRYPTION_KEY,user.driver!.cnicEncrypted!,`cnic:${userId}`)).toBe('1234512345671');
 expect(await fixture.db.auditLog.count({where:{action:'EXISTING_DRIVER_APPROVAL_SYNCED'}})).toBe(1);
 const overview=await new FinanceService(fixture.db,registration.config).overview(userId);expect(overview.driverStatus).toBe('VERIFIED');expect(overview.eligibilityReason).toContain('Top up');
 fetchMock.mockClear();expect(await syncExistingDriverApproval(registration,userId,token)).toEqual({synced:false,status:'VERIFIED'});expect(fetchMock).not.toHaveBeenCalled();expect(await fixture.db.document.count()).toBe(4);
});
it('does not turn a pending or rejected source into a verified driver',async()=>{
 for(const status of ['pending','rejected']){source.status=status;expect((await syncExistingDriverApproval(registration,userId,token)).synced).toBe(false);}
 expect((await fixture.db.driverProfile.findUniqueOrThrow({where:{userId}})).status).toBe('PENDING');expect(await fixture.db.document.count()).toBe(0);
});
it('cannot overwrite current API reviews, submitted applications or suspensions',async()=>{
 for(const status of ['VERIFIED','REJECTED','SUSPENDED'] as const){await fixture.db.driverProfile.update({where:{userId},data:{status,...(status==='REJECTED'?{rejectedAt:new Date(),canReapplyAt:new Date(Date.now()+86400000),rejectionReason:'Fixture rejection'}:{rejectedAt:null,canReapplyAt:null,rejectionReason:null})}});expect((await syncExistingDriverApproval(registration,userId,token)).status).toBe(status);}
 await fixture.db.driverProfile.update({where:{userId},data:{status:'PENDING',submittedAt:new Date()}});expect((await syncExistingDriverApproval(registration,userId,token)).synced).toBe(false);expect(fetchMock).not.toHaveBeenCalled();
});
it('rejects another identity, missing admin review and foreign private-document paths',async()=>{
 source.user_id=randomUUID();await expect(syncExistingDriverApproval(registration,userId,token)).rejects.toMatchObject({code:'IDENTITY_CONFLICT'});
 source.user_id=identity;source.reviewed_by=null;await expect(syncExistingDriverApproval(registration,userId,token)).rejects.toMatchObject({code:'APPROVAL_REVIEW_REQUIRED'});
 source.reviewed_by=randomUUID();source.driver_photo_path=`${randomUUID()}/driver.jpg`;await expect(syncExistingDriverApproval(registration,userId,token)).rejects.toMatchObject({code:'INVALID_DOCUMENT'});
 expect((await fixture.db.driverProfile.findUniqueOrThrow({where:{userId}})).status).toBe('PENDING');expect(await fixture.db.document.count()).toBe(0);
});
it('does not steal a vehicle or accept a revoked upstream session',async()=>{
 const other=await fixture.db.user.create({data:{phone:'+923000000082',roles:['DRIVER'],driver:{create:{vehicle:{create:{category:'MINI',make:'Suzuki',model:'Alto',color:'White',plateNumber:'TEST-110'}}}}}});
 await expect(syncExistingDriverApproval(registration,userId,token)).rejects.toMatchObject({code:'VEHICLE_CONFLICT'});
 expect((await fixture.db.driverProfile.findUniqueOrThrow({where:{userId:other.id},include:{vehicle:true}})).vehicle?.plateNumber).toBe('TEST-110');
 vi.stubGlobal('fetch',vi.fn(async()=>new Response('{}',{status:401})));await expect(syncExistingDriverApproval(registration,userId,token)).rejects.toMatchObject({status:401});
 expect((await fixture.db.driverProfile.findUniqueOrThrow({where:{userId}})).status).toBe('PENDING');
});
it('rejects an approval revoked while its private photos are being copied',async()=>{
 const original=fetchMock.getMockImplementation()! as (input:string|URL)=>Promise<Response>;
 fetchMock.mockImplementation(async(input:string|URL)=>{if(new URL(String(input)).pathname.startsWith('/storage/'))source.status='rejected';return original(input);});
 await expect(syncExistingDriverApproval(registration,userId,token)).rejects.toMatchObject({code:'STALE_APPROVAL'});
 expect((await fixture.db.driverProfile.findUniqueOrThrow({where:{userId}})).status).toBe('PENDING');
 expect(await fixture.db.auditLog.count({where:{action:'EXISTING_DRIVER_APPROVAL_SYNCED'}})).toBe(0);
});
