import {z} from 'zod';
import {decodeJwt} from 'jose';
import type {Config} from './config.js';
import {AppError,unauthorized} from './errors.js';
import {normalizePakistanPhone} from '@safar/shared';
export async function verifyMember(config:Config,accessToken:string){
 if(!config.SUPABASE_URL||!config.SUPABASE_PUBLISHABLE_KEY)throw new AppError(503,'AUTH_PROVIDER_UNAVAILABLE','Email account verification is not configured.');
 let response:Response;
 try{response=await fetch(`${config.SUPABASE_URL.replace(/\/$/,'')}/auth/v1/user`,{headers:{apikey:config.SUPABASE_PUBLISHABLE_KEY,Authorization:`Bearer ${accessToken}`},signal:AbortSignal.timeout(10000),redirect:'error'});}catch{throw new AppError(503,'AUTH_PROVIDER_UNAVAILABLE','Email account verification is temporarily unavailable.');}
 if(!response.ok)throw unauthorized();
 const user=z.object({id:z.uuid(),email:z.email(),email_confirmed_at:z.string().min(1),user_metadata:z.record(z.string(),z.unknown()).optional()}).safeParse(await response.json());if(!user.success)throw unauthorized();
 const claims=decodeJwt(accessToken);if(claims.sub!==user.data.id||typeof claims.exp!=='number'||claims.exp*1000<=Date.now())throw unauthorized();
 const metadata=user.data.user_metadata||{};
 const displayName=[metadata.safar_profile_name,metadata.full_name,metadata.name].find(v=>typeof v==='string'&&v.trim().length>=2&&v.trim().length<=100) as string|undefined;
 const contactName=typeof metadata.safar_profile_name==='string'&&metadata.safar_profile_name.trim().length>=2&&metadata.safar_profile_name.trim().length<=100?metadata.safar_profile_name.trim():null;
 const contactPhone=typeof metadata.safar_contact_phone==='string'?normalizePakistanPhone(metadata.safar_contact_phone):null;
 return {id:user.data.id,email:user.data.email.toLowerCase(),expiresAt:new Date(claims.exp*1000),displayName:displayName?.trim()||null,contactName,contactPhone};
}
