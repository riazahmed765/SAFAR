import {beforeAll,beforeEach,afterAll,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import request from 'supertest';
import pino from 'pino';
import {createTestDatabase,testConfig,TestRateLimiter} from './helpers.js';
import {AuthService} from '../src/auth-service.js';
import {MockOtpProvider} from '../src/otp-provider.js';
import {createApp} from '../src/app.js';
import {AppError,unauthorized} from '../src/errors.js';
import {seedDevelopment} from '../../prisma/seed-data.js';
import type {AdminIdentityProvider,AdminProof} from '../src/supabase-admin.js';
let f:Awaited<ReturnType<typeof createTestDatabase>>,auth:AuthService,identity:AdminProof,seedId:string,state:'ok'|'denied'|'offline',provider:AdminIdentityProvider,limiter:TestRateLimiter;
beforeAll(async()=>{f=await createTestDatabase();});afterAll(async()=>{await f?.close();});
beforeEach(async()=>{
 await f.db.$executeRawUnsafe('TRUNCATE users,otp_challenges CASCADE');
 const seed=await seedDevelopment(f.db,'+923000000001');seedId=seed.admin.id;state='ok';
 identity={id:randomUUID(),email:'admin@safar.test',fullName:'Existing SAFAR Admin',accessToken:'synthetic-provider-access-'.repeat(3),refreshToken:'synthetic-provider-refresh',expiresAt:new Date(Date.now()+3600000)};
 provider={async verify(token){if(state==='offline')throw new AppError(503,'AUTH_PROVIDER_UNAVAILABLE','Unavailable');if(state==='denied')throw new AppError(403,'ADMIN_REQUIRED','Denied');if(token!==identity.accessToken)throw unauthorized();const {refreshToken,...proof}=identity;return proof;},async password(email,password){if(email!==identity.email||password!=='synthetic-test-password')throw unauthorized();await this.verify(identity.accessToken);return identity;},async refresh(token){if(token!==identity.refreshToken)throw unauthorized();return identity;}};
 limiter=new TestRateLimiter();auth=new AuthService(f.db,testConfig(f.url),limiter,new MockOtpProvider(),provider);
});
it('links the verified old admin into the existing canonical ID and preserves audit/finance ownership',async()=>{
 const audit=await f.db.auditLog.create({data:{actorId:seedId,action:'EXISTING_ADMIN_ACTION',entityType:'Fixture',metadata:{}}});
 const login=await auth.adminPassword('admin@safar.test','synthetic-test-password','test');
 expect(login.user).toMatchObject({id:seedId,email:'admin@safar.test',phone:null,roles:['ADMIN','PASSENGER']});
 expect((await f.db.auditLog.findUniqueOrThrow({where:{id:audit.id}})).actorId).toBe(seedId);
 expect((await f.db.user.findUniqueOrThrow({where:{id:seedId}})).supabaseUserId).toBe(identity.id);expect(await f.db.user.count({where:{roles:{has:'ADMIN'}}})).toBe(1);
 await seedDevelopment(f.db,'+923000000001');expect(await f.db.user.count({where:{roles:{has:'ADMIN'}}})).toBe(1);expect(await f.db.user.findUnique({where:{phone:'+923000000001'}})).toBeNull();
 const session=await f.db.authSession.findFirstOrThrow({where:{userId:seedId}});expect(session.providerAccessEncrypted).not.toContain(identity.accessToken);expect(session.providerRefreshEncrypted).not.toContain(identity.refreshToken!);
});
it('revokes the demo session and pending demo OTP when the old identity is linked',async()=>{
 const challenge=await auth.requestOtp({phone:'+923000000001',role:'ADMIN',client:'ADMIN_WEB',locale:'en'},'test');const demo=await auth.verifyOtp(challenge.challengeId,challenge.developmentCode!,'test');
 limiter.advance(61000);const outstanding=await auth.requestOtp({phone:'+923000000001',role:'ADMIN',client:'ADMIN_WEB',locale:'en'},'test');
 await auth.adminPassword(identity.email,'synthetic-test-password','other');await expect(auth.authenticate(demo.accessToken)).rejects.toMatchObject({status:401});
 await expect(auth.verifyOtp(outstanding.challengeId,outstanding.developmentCode!,'test')).rejects.toMatchObject({status:400});limiter.advance(61000);
 const pending=await auth.requestOtp({phone:'+923000000001',role:'ADMIN',client:'ADMIN_WEB',locale:'en'},'other');expect(pending.developmentCode).toBeUndefined();
});
it('reuses one identity across password login and existing-session SSO, without returning provider tokens',async()=>{
 const first=await auth.adminPassword(identity.email,'synthetic-test-password','a');const second=await auth.exchangeSupabase(identity.accessToken,'b');expect(first.user.id).toBe(second.user.id);
 expect(second.user.id).toBe(seedId);expect(await f.db.user.count({where:{supabaseUserId:identity.id}})).toBe(1);expect(JSON.stringify(second)).not.toContain(identity.accessToken);expect(JSON.stringify(second)).not.toContain(identity.refreshToken!);
 const sso=await f.db.authSession.findFirstOrThrow({where:{userId:seedId,providerRefreshEncrypted:null}});expect(sso.expiresAt.getTime()).toBe(identity.expiresAt.getTime());
});
it('denies non-admin, forged tokens, wrong passwords and unexpected role fields',async()=>{
 const app=createApp(auth,pino({level:'silent'}),async()=> 'PONG');
 expect((await request(app).post('/v1/auth/admin/password').send({email:identity.email,password:'wrong'})).status).toBe(401);
 expect((await request(app).post('/v1/auth/admin/password').send({email:identity.email,password:'synthetic-test-password',role:'ADMIN'})).status).toBe(400);
 expect((await request(app).post('/v1/auth/supabase/exchange').send({accessToken:'forged-access-token'.repeat(4)})).status).toBe(401);
 state='denied';await expect(auth.exchangeSupabase(identity.accessToken,'other')).rejects.toMatchObject({status:403});expect((await f.db.user.findUniqueOrThrow({where:{id:seedId}})).supabaseUserId).toBeNull();
});
it('uses HttpOnly admin cookies, refuses bad Origins, and restores the same account',async()=>{
 const app=createApp(auth,pino({level:'silent'}),async()=> 'PONG');
 const login=await request(app).post('/v1/auth/admin/password').set('Origin','http://localhost:3000').send({email:identity.email,password:'synthetic-test-password'});expect(login.status).toBe(200);expect(login.body.refreshToken).toBeUndefined();
 const setCookie=login.headers['set-cookie'][0];expect(setCookie).toContain('HttpOnly');expect(setCookie).toContain('SameSite=Strict');const cookie=setCookie.split(';')[0];
 const refresh=await request(app).post('/v1/auth/refresh').set('Cookie',cookie).set('X-Safar-Client','admin').set('Origin','http://localhost:3000').send({});expect(refresh.status).toBe(200);expect(refresh.body.user.id).toBe(seedId);
 expect((await request(app).get('/v1/admin/finance/drivers').set('Authorization',`Bearer ${refresh.body.accessToken}`)).status).toBe(200);
 expect((await request(app).post('/v1/auth/admin/password').set('Origin','https://attacker.invalid').send({email:identity.email,password:'synthetic-test-password'})).status).toBe(403);
});
it('fails closed on provider outage or role removal and respects local account blocks',async()=>{
 const login=await auth.adminPassword(identity.email,'synthetic-test-password','test');state='denied';await expect(auth.authenticate(login.accessToken)).rejects.toMatchObject({status:403});
 state='offline';await expect(auth.authenticate(login.accessToken)).rejects.toMatchObject({status:503});state='ok';
 await f.db.user.update({where:{id:seedId},data:{status:'BLOCKED'}});await expect(auth.adminPassword(identity.email,'synthetic-test-password','other')).rejects.toMatchObject({status:401});
});
it('rotates provider and API refresh credentials together and rejects a provider identity mismatch',async()=>{
 const login=await auth.adminPassword(identity.email,'synthetic-test-password','test');
 const old=identity.accessToken;identity={...identity,accessToken:'rotated-provider-access-'.repeat(3)};
 const refreshed=await auth.refresh(login.refreshToken,'ADMIN_WEB');expect(refreshed.user.id).toBe(seedId);await expect(auth.authenticate(refreshed.accessToken)).resolves.toMatchObject({user:{id:seedId}});
 const session=await f.db.authSession.findFirstOrThrow({where:{userId:seedId}});expect(session.providerAccessEncrypted).not.toContain(old);
 identity={...identity,id:randomUUID()};await expect(auth.refresh(refreshed.refreshToken,'ADMIN_WEB')).rejects.toMatchObject({status:401});await expect(auth.authenticate(refreshed.accessToken)).rejects.toMatchObject({status:401});
});
it('rate-limits password guessing and denies anonymous private-data requests',async()=>{
 const app=createApp(auth,pino({level:'silent'}),async()=> 'PONG');for(let i=0;i<5;i++)expect((await request(app).post('/v1/auth/admin/password').send({email:identity.email,password:'wrong'})).status).toBe(401);
 expect((await request(app).post('/v1/auth/admin/password').send({email:identity.email,password:'wrong'})).status).toBe(429);
 for(const path of ['/v1/me','/v1/registration','/v1/profile-requests','/v1/admin/profile-requests','/v1/admin/drivers','/v1/admin/finance/withdrawals','/v1/admin/finance/top-ups','/v1/admin/finance/settings','/v1/driver/wallet'])expect((await request(app).get(path)).status).toBe(401);
});
it('uses host-only Secure cookies and hides API documentation in production',async()=>{
 const config={...testConfig(f.url),NODE_ENV:'production' as const,origins:['https://admin.safar.example']};
 const production=new AuthService(f.db,config,new TestRateLimiter(),new MockOtpProvider(),provider),app=createApp(production,pino({level:'silent'}),async()=> 'PONG');
 const login=await request(app).post('/v1/auth/admin/password').set('Origin','https://admin.safar.example').send({email:identity.email,password:'synthetic-test-password'});expect(login.status).toBe(200);
 const cookie=login.headers['set-cookie'][0];expect(cookie).toMatch(/^__Host-safar_admin_refresh=/);expect(cookie).toContain('Path=/;');expect(cookie).toContain('Secure');expect(cookie).toContain('HttpOnly');expect(cookie).not.toContain('Domain=');
 expect(login.headers['cache-control']).toBe('no-store');expect(login.headers['x-content-type-options']).toBe('nosniff');expect(login.headers['x-powered-by']).toBeUndefined();
 for(const path of ['/docs','/openapi.json'])expect((await request(app).get(path)).status).toBe(404);
 expect((await request(app).post('/v1/auth/refresh').set('Cookie',cookie.split(';')[0]).set('X-Safar-Client','admin').send({})).status).toBe(403);
});
it('disables old admin OTP access and sessions as soon as verified identity login is configured',async()=>{
 const challenge=await auth.requestOtp({phone:'+923000000001',role:'PASSENGER',client:'WEB',locale:'en'},'before');const old=await auth.verifyOtp(challenge.challengeId,challenge.developmentCode!,'before');
 const config={...testConfig(f.url),SUPABASE_URL:'https://identity.example',SUPABASE_PUBLISHABLE_KEY:'public-test-key'.repeat(3)};
 const secured=new AuthService(f.db,config,new TestRateLimiter(),new MockOtpProvider(),provider);
 await expect(secured.authenticate(old.accessToken)).rejects.toMatchObject({status:401});await expect(secured.refresh(old.refreshToken,'WEB')).rejects.toMatchObject({status:401});
 for(const role of ['ADMIN','PASSENGER','DRIVER'] as const){const limited=new AuthService(f.db,config,new TestRateLimiter(),new MockOtpProvider(),provider);expect((await limited.requestOtp({phone:'+923000000001',role,client:'WEB',locale:'en'},role)).developmentCode).toBeUndefined();}
 expect((await secured.adminPassword(identity.email,'synthetic-test-password','verified')).user.id).toBe(seedId);
});
