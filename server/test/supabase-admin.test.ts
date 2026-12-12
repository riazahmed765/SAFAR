import {afterEach,it,expect,vi} from 'vitest';
import {SupabaseAdminProvider} from '../src/supabase-admin.js';
import {testConfig} from './helpers.js';
const id='00000000-0000-4000-8000-000000000001';
const config={...testConfig('postgresql://test:test@localhost:5432/safar_test'),SUPABASE_URL:'https://identity.example',SUPABASE_PUBLISHABLE_KEY:'public-test-key'.repeat(3)};
const jwt=(sub=id,exp=Math.floor(Date.now()/1000)+600)=>`${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify({sub,exp})).toString('base64url')}.synthetic`;
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
function fixture(overrides:{user?:unknown;role?:unknown;profile?:unknown}={}){
 const token=jwt();const fetcher=vi.fn(async(url:string)=>{
  const body=url.includes('/token?')?{access_token:token,refresh_token:'private-provider-refresh'}:url.endsWith('/user')?overrides.user??{id,email:'ADMIN@safar.test',email_confirmed_at:new Date().toISOString()}:url.includes('/rpc/')?overrides.role??true:overrides.profile??[{id,full_name:'SAFAR Admin',is_admin:true}];
  return Response.json(body);
 });vi.stubGlobal('fetch',fetcher);return {token,fetcher,provider:new SupabaseAdminProvider(config)};
}
it('uses only the configured provider and requires both protected role checks',async()=>{
 const {provider,token,fetcher}=fixture();expect(await provider.verify(token)).toMatchObject({id,email:'admin@safar.test',fullName:'SAFAR Admin'});
 expect(fetcher.mock.calls.map(([url])=>url)).toEqual(['https://identity.example/auth/v1/user','https://identity.example/rest/v1/rpc/is_safar_admin',`https://identity.example/rest/v1/profiles?select=id,full_name,is_admin&id=eq.${id}&limit=1`]);
 await provider.verify(token);expect(fetcher).toHaveBeenCalledTimes(3);
});
it('ignores client metadata and rejects missing email verification or inconsistent admin profiles',async()=>{
 const denied=fixture({role:false,user:{id,email:'admin@safar.test',email_confirmed_at:'verified',user_metadata:{is_admin:true,role:'ADMIN'}}});await expect(denied.provider.verify(denied.token)).rejects.toMatchObject({status:403});
 const unconfirmed=fixture({user:{id,email:'admin@safar.test',user_metadata:{is_admin:true}}});await expect(unconfirmed.provider.verify(unconfirmed.token)).rejects.toMatchObject({status:401});
 const mismatch=fixture({profile:[{id:'00000000-0000-4000-8000-000000000002',is_admin:true}]});await expect(mismatch.provider.verify(mismatch.token)).rejects.toMatchObject({status:403});
});
it('rejects expired or mismatched token subjects even when a provider response is otherwise valid',async()=>{
 const {provider}=fixture();await expect(provider.verify(jwt(id,1))).rejects.toMatchObject({status:401});await expect(provider.verify(jwt('another-user'))).rejects.toMatchObject({status:401});
});
it('bounds cached admin role verification to fifteen seconds',async()=>{
 vi.useFakeTimers();const {provider,token,fetcher}=fixture();await provider.verify(token);vi.advanceTimersByTime(15001);await provider.verify(token);expect(fetcher).toHaveBeenCalledTimes(6);
});
it('does not leak provider messages or credentials when requests fail',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({message:'secret-database-detail'},{status:500})));
 await expect(new SupabaseAdminProvider(config).verify(jwt())).rejects.toMatchObject({status:503,message:'SAFAR account verification is temporarily unavailable.'});
 vi.stubGlobal('fetch',vi.fn(async()=>{throw new Error('private-network-details');}));await expect(new SupabaseAdminProvider(config).password('admin@safar.test','secret')).rejects.toMatchObject({status:503,message:'SAFAR account verification is temporarily unavailable.'});
});
it('verifies returned password/refresh sessions before accepting them',async()=>{
 const {provider,fetcher}=fixture();expect((await provider.password('admin@safar.test','test-password')).refreshToken).toBe('private-provider-refresh');expect(fetcher.mock.calls[0][0]).toBe('https://identity.example/auth/v1/token?grant_type=password');
 expect((await provider.refresh('private-provider-refresh')).id).toBe(id);expect(fetcher.mock.calls.some(([url])=>url.endsWith('grant_type=refresh_token'))).toBe(true);
});
