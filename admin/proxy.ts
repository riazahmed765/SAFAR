import {NextRequest,NextResponse} from 'next/server';
export function proxy(request:NextRequest){
 const nonce=Buffer.from(crypto.randomUUID()).toString('base64'),isDev=process.env.NODE_ENV==='development';
 const api=new URL(process.env.NEXT_PUBLIC_API_URL||'http://localhost:4000');const connect=new Set(["'self'",api.origin]);
 if(['localhost','127.0.0.1'].includes(api.hostname)){const other=new URL(api);other.hostname=api.hostname==='localhost'?'127.0.0.1':'localhost';connect.add(other.origin);}
 if(isDev){connect.add('ws://localhost:3000');connect.add('ws://127.0.0.1:3000');}
 const csp=["default-src 'self'",`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev?" 'unsafe-eval'":''}`,"style-src 'self' 'unsafe-inline'","img-src 'self' data: blob:","font-src 'self'",`connect-src ${[...connect].join(' ')}`,"object-src 'none'","base-uri 'self'","form-action 'self'","frame-ancestors 'none'",...(request.nextUrl.protocol==='https:'?['upgrade-insecure-requests']:[])].join('; ');
 const headers=new Headers(request.headers);headers.set('x-nonce',nonce);headers.set('Content-Security-Policy',csp);
 const response=NextResponse.next({request:{headers}});response.headers.set('Content-Security-Policy',csp);response.headers.set('X-Frame-Options','DENY');response.headers.set('X-Content-Type-Options','nosniff');response.headers.set('Referrer-Policy','no-referrer');response.headers.set('Permissions-Policy','camera=(), microphone=(), geolocation=()');response.headers.set('Cache-Control','private, no-store');if(request.nextUrl.protocol==='https:')response.headers.set('Strict-Transport-Security','max-age=31536000; includeSubDomains');return response;
}
export const config={matcher:['/((?!_next/static|_next/image|favicon.ico).*)']};
