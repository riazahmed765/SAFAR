import {afterAll,expect,it} from 'vitest';
import {parseEnv} from 'node:util';
import {startProviderSetup,mergeProviderEnv} from '../dev/provider-setup.js';
let setup:Awaited<ReturnType<typeof startProviderSetup>>|undefined;
afterAll(async()=>{await new Promise<void>(done=>{if(setup)setup.server.close(()=>done());else done();});});
it('preserves database/encryption/provider mode and safely quotes provider secrets',()=>{
 const source='DATA_ENCRYPTION_KEY=unchanged\nOTP_PROVIDER=mock\nTWILIO_AUTH_TOKEN=old\n';
 const merged=mergeProviderEnv(source,{TWILIO_AUTH_TOKEN:'secret # with "quotes" and $text',S3_BUCKET:'safar-private'});const env=parseEnv(merged);
 expect(env.DATA_ENCRYPTION_KEY).toBe('unchanged');expect(env.OTP_PROVIDER).toBe('mock');expect(env.TWILIO_AUTH_TOKEN).toBe('secret # with "quotes" and $text');
 expect(()=>mergeProviderEnv(source,{TWILIO_AUTH_TOKEN:'secret\nOTP_PROVIDER=twilio'})).toThrow();
 expect(env.S3_BUCKET).toBe('safar-private');
});
it('binds setup locally, blocks foreign origins and never exposes current secrets',async()=>{
 setup=await startProviderSetup(0);const response=await fetch(setup.url);expect(response.status).toBe(200);expect(response.headers.get('cache-control')).toBe('no-store');
 const html=await response.text();expect(html).toContain('SMS delivery has not been tested.');expect(html).not.toContain('process.env');
 const origin=new URL(setup.url).origin;
 const rejected=await fetch(`${setup.url}/save`,{method:'POST',headers:{Origin:'https://untrusted.example','Content-Type':'application/json'},body:'{}'});expect(rejected.status).toBe(403);
 const invalid=await fetch(`${setup.url}/save`,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Setup-Token':'wrong'},body:'{}'});expect(invalid.status).toBe(403);
 expect((await fetch(`${origin}/`)).status).toBe(404);
});
