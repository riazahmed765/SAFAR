import {afterEach,it,expect,vi} from 'vitest';
import {NextRequest} from 'next/server';
import {proxy} from '../proxy.js';
afterEach(()=>vi.unstubAllEnvs());
it('issues a new nonce per admin response and restricts scripts, framing and caching',()=>{
 vi.stubEnv('NODE_ENV','production');vi.stubEnv('NEXT_PUBLIC_API_URL','https://api.safar.example');
 const first=proxy(new NextRequest('https://admin.safar.example/')),second=proxy(new NextRequest('https://admin.safar.example/'));
 const csp=first.headers.get('content-security-policy')!;expect(csp).toContain("'strict-dynamic'");expect(csp).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);expect(csp).not.toContain('unsafe-eval');expect(csp).toContain('connect-src \'self\' https://api.safar.example');expect(csp).toContain("frame-ancestors 'none'");expect(csp).toContain('upgrade-insecure-requests');
 expect(second.headers.get('content-security-policy')).not.toBe(csp);expect(first.headers.get('x-frame-options')).toBe('DENY');expect(first.headers.get('cache-control')).toBe('private, no-store');expect(first.headers.get('referrer-policy')).toBe('no-referrer');expect(first.headers.get('strict-transport-security')).toContain('max-age=31536000');
});
