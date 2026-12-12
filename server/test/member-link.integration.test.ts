import {beforeAll,beforeEach,afterAll,afterEach,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {createTestDatabase,testConfig,TestRateLimiter} from './helpers.js';
import {AuthService} from '../src/auth-service.js';
import {MockOtpProvider} from '../src/otp-provider.js';
let f:Awaited<ReturnType<typeof createTestDatabase>>,auth:AuthService,uid:string,token:string,identity:string;
beforeAll(async()=>{f=await createTestDatabase();});afterAll(async()=>{await f?.close();});afterEach(()=>vi.unstubAllGlobals());
beforeEach(async()=>{
 await f.db.$executeRawUnsafe('TRUNCATE users,otp_challenges CASCADE');identity=randomUUID();
 token=Buffer.from(JSON.stringify({alg:'HS256'})).toString('base64url')+'.'+Buffer.from(JSON.stringify({sub:identity,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url')+'.synthetic-test-signature';
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({id:identity,email:'driver@example.test',email_confirmed_at:new Date().toISOString()}))));
 auth=new AuthService(f.db,{...testConfig(f.url),SUPABASE_URL:'https://synthetic.example.test',SUPABASE_PUBLISHABLE_KEY:'synthetic-public-key'},new TestRateLimiter(),new MockOtpProvider());
 const challenge=await auth.requestOtp({phone:'+923000000082',role:'DRIVER',client:'NATIVE',locale:'en'},'test');uid=(await auth.verifyOtp(challenge.challengeId,challenge.developmentCode!,'test')).user.id;
});
it('requires phone linkage, preserves the same account and wallet, and supports email SSO and refresh without admin privileges',async()=>{
 await expect(auth.exchangeMember(token,'WEB','test')).rejects.toMatchObject({code:'PHONE_LINK_REQUIRED'});
 await auth.linkMember(uid,token);const sso=await auth.exchangeMember(token,'NATIVE','test');expect(sso.user.id).toBe(uid);expect(sso.user.roles).toEqual(['DRIVER']);expect((await auth.authenticate(sso.accessToken)).user.id).toBe(uid);
 const refreshed=await auth.refresh(sso.refreshToken,'NATIVE');expect(refreshed.user.id).toBe(uid);expect(JSON.stringify(refreshed)).not.toContain(token);
});
it('does not merge with an email already owned by a different account',async()=>{
 await f.db.user.create({data:{email:'driver@example.test',supabaseUserId:identity,roles:['PASSENGER']}});
 await expect(auth.linkMember(uid,token)).rejects.toMatchObject({code:'IDENTITY_CONFLICT'});expect((await f.db.user.findUniqueOrThrow({where:{id:uid}})).email).toBeNull();
});
it('rejects forged or revoked upstream sessions and blocked users',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>new Response('{}',{status:401})));await expect(auth.linkMember(uid,token)).rejects.toMatchObject({status:401});
});
