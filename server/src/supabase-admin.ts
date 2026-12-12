import {z} from 'zod';
import {decodeJwt} from 'jose';
import {createHash} from 'node:crypto';
import type {Config} from './config.js';
import {AppError,unauthorized} from './errors.js';
export type AdminProof={id:string;email:string;fullName:string|null;accessToken:string;refreshToken?:string;expiresAt:Date};
export interface AdminIdentityProvider {verify(accessToken:string):Promise<AdminProof>;password(email:string,password:string):Promise<AdminProof>;refresh(refreshToken:string):Promise<AdminProof>;}
const userSchema=z.object({id:z.uuid(),email:z.email(),email_confirmed_at:z.string().min(1)});
export class SupabaseAdminProvider implements AdminIdentityProvider{
 private cache=new Map<string,{proof:AdminProof;until:number}>();
 constructor(private config:Config){}
 private get origin(){if(!this.config.SUPABASE_URL||!this.config.SUPABASE_PUBLISHABLE_KEY)throw new AppError(503,'AUTH_PROVIDER_UNAVAILABLE','The existing SAFAR account service is not configured.');return this.config.SUPABASE_URL.replace(/\/$/,'');}
 private async call(path:string,accessToken?:string,body?:unknown){
  try{const r=await fetch(`${this.origin}${path}`,{method:body===undefined?'GET':'POST',headers:{apikey:this.config.SUPABASE_PUBLISHABLE_KEY!,...(accessToken?{Authorization:`Bearer ${accessToken}`}:{'Content-Type':'application/json'}),...(body!==undefined?{'Content-Type':'application/json'}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(5000),redirect:'error'});
   if(!r.ok){if(r.status>=500||r.status===429)throw new AppError(503,'AUTH_PROVIDER_UNAVAILABLE','SAFAR account verification is temporarily unavailable.');throw unauthorized();}return await r.json();
  }catch(e){if(e instanceof AppError)throw e;throw new AppError(503,'AUTH_PROVIDER_UNAVAILABLE','SAFAR account verification is temporarily unavailable.');}
 }
 async verify(accessToken:string){
  const hash=createHash('sha256').update(accessToken).digest('hex'),cached=this.cache.get(hash);if(cached&&cached.until>Date.now()&&cached.proof.expiresAt.getTime()>Date.now())return cached.proof;
  const raw=await this.call('/auth/v1/user',accessToken),parsed=userSchema.safeParse(raw);if(!parsed.success)throw unauthorized();const user=parsed.data;
  // Server-verified identity + protected DB role. user_metadata/email alone cannot grant ADMIN.
  const isAdmin=await this.call('/rest/v1/rpc/is_safar_admin',accessToken,{});if(isAdmin!==true)throw new AppError(403,'ADMIN_REQUIRED','This SAFAR account does not have admin access.');
  const profiles=await this.call(`/rest/v1/profiles?select=id,full_name,is_admin&id=eq.${user.id}&limit=1`,accessToken);
  if(!Array.isArray(profiles)||profiles[0]?.id!==user.id||profiles[0]?.is_admin!==true)throw new AppError(403,'ADMIN_REQUIRED','This SAFAR account does not have admin access.');
  let claims;try{claims=decodeJwt(accessToken);}catch{throw unauthorized();}if(claims.sub!==user.id||typeof claims.exp!=='number'||claims.exp*1000<=Date.now())throw unauthorized();
  const proof:AdminProof={id:user.id,email:user.email.toLowerCase(),fullName:typeof profiles[0].full_name==='string'?profiles[0].full_name:null,accessToken,expiresAt:new Date(claims.exp*1000)};
  for(const [key,value]of this.cache)if(value.until<=Date.now())this.cache.delete(key);if(this.cache.size>1000)this.cache.clear();this.cache.set(hash,{proof,until:Date.now()+15000});return proof;
 }
 private async token(body:unknown,grant:string){const data=await this.call(`/auth/v1/token?grant_type=${grant}`,undefined,body);if(typeof data.access_token!=='string'||typeof data.refresh_token!=='string')throw unauthorized();return {...await this.verify(data.access_token),refreshToken:data.refresh_token};}
 password(email:string,password:string){return this.token({email,password},'password');}
 refresh(refreshToken:string){return this.token({refresh_token:refreshToken},'refresh_token');}
}
