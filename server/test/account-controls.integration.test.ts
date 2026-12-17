import {beforeAll,beforeEach,afterAll,afterEach,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import request from 'supertest';
import pino from 'pino';
import {createTestDatabase,testConfig,TestRateLimiter} from './helpers.js';
import {AuthService} from '../src/auth-service.js';
import {MockOtpProvider} from '../src/otp-provider.js';
import {changeAccountStatus} from '../src/account-controls.js';
import {createApp} from '../src/app.js';
import {FinanceService} from '../src/finance-service.js';

let f:Awaited<ReturnType<typeof createTestDatabase>>,auth:AuthService,adminId:string,memberId:string,access:string,refresh:string;
beforeAll(async()=>{f=await createTestDatabase();});afterAll(async()=>{await f?.close();});afterEach(()=>vi.unstubAllGlobals());
beforeEach(async()=>{
 await f.db.$executeRawUnsafe('TRUNCATE users,otp_challenges CASCADE');
 auth=new AuthService(f.db,testConfig(f.url),new TestRateLimiter(),new MockOtpProvider());
 const admin=await f.db.user.create({data:{roles:['ADMIN'],fullName:'Test admin',phone:'+923000000090'}});adminId=admin.id;
 const challenge=await auth.requestOtp({phone:'+923000000091',role:'DRIVER',client:'NATIVE',locale:'en'},'test');
 const login=await auth.verifyOtp(challenge.challengeId,challenge.developmentCode!,'test');memberId=login.user.id;access=login.accessToken;refresh=login.refreshToken;
 const finance=new FinanceService(f.db,testConfig(f.url));
 await finance.adjustment(adminId,memberId,{amountPaise:'300000',direction:'CREDIT',reason:'Development test fixture balance',idempotencyKey:randomUUID()});
 const driver=await f.db.driverProfile.update({where:{userId:memberId},data:{status:'VERIFIED',commissionOverrideBps:900}});
 await f.db.driverPresence.create({data:{driverId:driver.id,isOnline:true}});
});
it('suspends immediately, revokes sessions, takes driver offline, preserves money and verification, and audits the reason',async()=>{
 const result=await changeAccountStatus(f.db,adminId,memberId,{status:'SUSPENDED',expectedStatus:'ACTIVE',reason:'Driver requested a pause'});
 expect(result.user.status).toBe('SUSPENDED');
 await expect(auth.authenticate(access)).rejects.toMatchObject({status:401});await expect(auth.refresh(refresh,'NATIVE')).rejects.toMatchObject({status:401});
 const d=await f.db.driverProfile.findUniqueOrThrow({where:{userId:memberId},include:{presence:true,user:{include:{wallet:true}}}});
 expect(d.status).toBe('VERIFIED');expect(d.commissionOverrideBps).toBe(900);expect(d.presence?.isOnline).toBe(false);expect(d.user.wallet?.balancePaise).toBe(300000n);
 const audit=await f.db.auditLog.findFirstOrThrow({where:{action:'ACCOUNT_STATUS_CHANGED'}});expect(audit.metadata).toMatchObject({previousStatus:'ACTIVE',status:'SUSPENDED',reason:'Driver requested a pause'});
});
it('rejects stale decisions, non-admin calls, administrator changes and missing reasons',async()=>{
 await expect(changeAccountStatus(f.db,memberId,memberId,{status:'SUSPENDED',expectedStatus:'ACTIVE',reason:'Test reason'})).rejects.toMatchObject({status:403});
 await expect(changeAccountStatus(f.db,adminId,adminId,{status:'SUSPENDED',expectedStatus:'ACTIVE',reason:'Test reason'})).rejects.toMatchObject({code:'ADMIN_ACCOUNT_PROTECTED'});
 await expect(changeAccountStatus(f.db,adminId,memberId,{status:'SUSPENDED',expectedStatus:'DEACTIVATED',reason:'Test reason'})).rejects.toMatchObject({code:'STALE_ACCOUNT'});
 await expect(changeAccountStatus(f.db,adminId,memberId,{status:'DEACTIVATED',expectedStatus:'ACTIVE',reason:' '})).rejects.toThrow();
 expect(await f.db.auditLog.count({where:{action:'ACCOUNT_STATUS_CHANGED'}})).toBe(0);
});
it('blocks OTP while deactivated and restores login when reactivated without restoring old sessions',async()=>{
 await changeAccountStatus(f.db,adminId,memberId,{status:'DEACTIVATED',expectedStatus:'ACTIVE',reason:'Account owner requested pause'});
 const otherAuth=new AuthService(f.db,testConfig(f.url),new TestRateLimiter(),new MockOtpProvider());
 const blocked=await otherAuth.requestOtp({phone:'+923000000091',role:'DRIVER',client:'NATIVE',locale:'en'},'other');expect(blocked.developmentCode).toBeUndefined();
 await changeAccountStatus(f.db,adminId,memberId,{status:'ACTIVE',expectedStatus:'DEACTIVATED',reason:'Account owner returned'});
 await expect(auth.authenticate(access)).rejects.toMatchObject({status:401});
 const freshAuth=new AuthService(f.db,testConfig(f.url),new TestRateLimiter(),new MockOtpProvider());const c=await freshAuth.requestOtp({phone:'+923000000091',role:'DRIVER',client:'NATIVE',locale:'en'},'fresh');expect(c.developmentCode).toBeTruthy();
 const logged=await freshAuth.verifyOtp(c.challengeId,c.developmentCode!,'fresh');expect(logged.user.id).toBe(memberId);
});
it('protects the HTTP change route and allows only the authenticated owner to read inactive status via email',async()=>{
 const app=createApp(auth,pino({level:'silent'}),async()=>true);
 expect((await request(app).post(`/v1/admin/users/${memberId}/status`).send({})).status).toBe(401);
 expect((await request(app).post(`/v1/admin/users/${memberId}/status`).set('Authorization',`Bearer ${access}`).send({status:'SUSPENDED',expectedStatus:'ACTIVE',reason:'Test reason'})).status).toBe(403);
 const sourceId=randomUUID();await f.db.user.update({where:{id:memberId},data:{supabaseUserId:sourceId,email:'owner@example.test'}});
 const token=Buffer.from('{"alg":"HS256"}').toString('base64url')+'.'+Buffer.from(JSON.stringify({sub:sourceId,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url')+'.synthetic';
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({id:sourceId,email:'owner@example.test',email_confirmed_at:new Date().toISOString()}))));
 const emailAuth=new AuthService(f.db,{...testConfig(f.url),SUPABASE_URL:'https://synthetic.example.test',SUPABASE_PUBLISHABLE_KEY:'synthetic-public-key'},new TestRateLimiter(),new MockOtpProvider());
 await changeAccountStatus(f.db,adminId,memberId,{status:'SUSPENDED',expectedStatus:'ACTIVE',reason:'Temporary suspension'});
 const state=await emailAuth.memberStatus(token);expect(state.user?.id).toBe(memberId);expect(state.user?.status).toBe('SUSPENDED');
 await expect(emailAuth.exchangeMember(token,'WEB','test')).rejects.toMatchObject({status:401});
 vi.stubGlobal('fetch',vi.fn(async()=>new Response('{}',{status:401})));await expect(emailAuth.memberStatus(token)).rejects.toMatchObject({status:401});
});
