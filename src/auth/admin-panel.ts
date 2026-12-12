import {Platform} from 'react-native';
import * as Linking from 'expo-linking';
import {resolveApiUrl} from '@safar/shared';
import {supabase} from './supabase';
function hostname(){return Platform.OS==='web'&&typeof window!=='undefined'?window.location.hostname:undefined;}
export async function bridgeAdminSession(accessToken:string,signal?:AbortSignal){
 if(Platform.OS!=='web')return;
 const api=resolveApiUrl(process.env.EXPO_PUBLIC_API_URL||'http://localhost:4000',hostname());
 const timeout=AbortSignal.timeout(20000);
 const response=await fetch(`${api}/v1/auth/supabase/exchange`,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json','X-Safar-Client':'admin'},body:JSON.stringify({accessToken}),signal:signal?AbortSignal.any([signal,timeout]):timeout});
 if(!response.ok)throw new Error('Please sign in with your existing SAFAR admin account.');
}
export async function openAdminPanel(){
 const url=resolveApiUrl(process.env.EXPO_PUBLIC_ADMIN_URL||'http://localhost:3000',hostname());if(!['http:','https:'].includes(new URL(url).protocol))throw new Error('The admin panel address is not configured correctly.');
 if(Platform.OS==='web'&&typeof window!=='undefined'){
  let timer:ReturnType<typeof setTimeout>|undefined;
  const controller=new AbortController();
  try{
   // Session refresh may be waiting on a network request or another auth lock.
   // Optional single sign-in must never prevent opening the dashboard login.
   await Promise.race([
    (async()=>{const {data}=await supabase?.auth.getSession()||{data:{session:null}};if(!controller.signal.aborted&&data.session?.access_token)await bridgeAdminSession(data.session.access_token,controller.signal);})(),
    new Promise<void>(resolve=>{timer=setTimeout(()=>{controller.abort();resolve();},5000);}),
   ]);
  }catch{/* The dashboard also provides the same account's email/password login. */}
  finally{if(timer)clearTimeout(timer);}
  window.location.assign(url);
 }else await Linking.openURL(url);
}
