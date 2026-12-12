// Local operator helper: never mount this server in the public SAFAR API.
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
export function mergeProviderEnv(source:string, values:Record<string,string>) {
 let next=source;
 for(const [key,value] of Object.entries(values)) {
  if(!/^[A-Z][A-Z0-9_]*$/.test(key)||/[\\\r\n\0]/.test(value)||(value.includes('"')&&value.includes("'"))) throw new Error('Invalid configuration.');
  // Node --env-file and dotenv do not parse JSON-escaped quotation marks.
  const quote=value.includes('"')?"'":'"';
  const line=`${key}=${quote}${value}${quote}`;
  const pattern=new RegExp(`^${key}=.*$`,'m');next=pattern.test(next)?next.replace(pattern,()=>line):`${next.trimEnd()}\n${line}\n`;
 }
 return next;
}
const smsSchema=z.object({kind:z.literal('sms'),sid:z.string().regex(/^AC[a-f0-9]{32}$/i),token:z.string().regex(/^[a-f0-9]{32}$/i),sender:z.string().trim().regex(/^(?:\+[1-9]\d{7,14}|(?=.*[A-Za-z])[A-Za-z0-9 ]{1,11})$/)}).strict();
const s3Schema=z.object({kind:z.literal('storage'),endpoint:z.url().refine(v=>new URL(v).protocol==='https:'&&!new URL(v).username&&!new URL(v).password),region:z.string().regex(/^[a-z0-9-]{2,60}$/),bucket:z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/),access:z.string().trim().min(8).max(512),secret:z.string().trim().min(16).max(512)}).strict();
const schema=z.discriminatedUnion('kind',[smsSchema,s3Schema]);
function page(nonce:string,path:string) {return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>SAFAR SMS & Storage Setup</title><style nonce="${nonce}">*{box-sizing:border-box}body{font:16px/1.6 system-ui;margin:0;background:#f4f5ef;color:#19372c;padding:24px}main{max-width:800px;margin:auto}section{background:white;border:1px solid #dce5d7;border-radius:18px;padding:24px;margin:20px 0}h1{line-height:1.2}a{color:#117554}label{display:block;font-size:14px;font-weight:600;margin-top:14px}input{display:block;width:100%;padding:12px;border:1px solid #ccd8c7;border-radius:9px;font:inherit}button{padding:13px 20px;background:#117554;color:white;border:0;border-radius:9px;font:inherit;margin-top:18px;cursor:pointer}button:disabled{opacity:.5}.status{white-space:pre-wrap;background:#edf4e8;padding:12px;border-radius:9px}small{color:#65776a}</style></head><body><main><h1>SAFAR · Real SMS & private storage</h1><p>Accounts/keys abhi pending hain. Neeche account pages kholein. Keys sirf is local page mein dalein, chat mein nahi.</p><section><h2>1. SMS account</h2><ol><li><a href="https://www.twilio.com/try-twilio" target="_blank" rel="noreferrer">Twilio account banayein</a> aur email/phone verification complete karein.</li><li><a href="https://console.twilio.com/" target="_blank" rel="noreferrer">Console</a> se Account SID aur Auth Token lein.</li><li>SMS-enabled number ya Pakistan ke liye approved sender configure karein. Sender approval, geographic permissions aur account limits provider mein check karein.</li></ol><form data-kind="sms" autocomplete="off"><label>Account SID<input name="sid" required placeholder="AC…" maxlength="34"></label><label>Auth Token<input name="token" type="password" required autocomplete="off" maxlength="32"></label><label>Approved sender / Twilio number<input name="sender" required placeholder="+… or approved sender" maxlength="16"></label><button>Save SMS credentials</button><p class="status" role="status">SMS delivery has not been tested.</p></form></section><section><h2>2. Private document storage</h2><p>Aapka existing SAFAR Supabase project S3-compatible storage deta hai.</p><ol><li><a href="https://supabase.com/dashboard/project/flkbhtpoknzeazussttk/storage/buckets" target="_blank" rel="noreferrer">Storage</a> mein <b>safar-private</b> bucket banayein; <b>Public bucket OFF</b> rakhein.</li><li>Storage settings → S3 connection mein access keys generate karein; wahin se endpoint aur region copy karein. Publishable/anon key yahan nahi chalegi.</li><li><a href="https://supabase.com/docs/guides/storage/s3/authentication" target="_blank" rel="noreferrer">Official S3 setup guide</a></li></ol><form data-kind="storage" autocomplete="off"><label>HTTPS S3 endpoint<input name="endpoint" type="url" value="https://flkbhtpoknzeazussttk.storage.supabase.co/storage/v1/s3" required></label><label>Region (copy from dashboard)<input name="region" required placeholder="Dashboard region"></label><label>Private bucket<input name="bucket" value="safar-private" required></label><label>S3 Access Key ID<input name="access" type="password" autocomplete="off" required></label><label>S3 Secret Access Key<input name="secret" type="password" autocomplete="off" required></label><button>Save storage credentials</button><p class="status" role="status">Cloud storage connection has not been tested.</p></form></section><p><b>Saving keys does not enable paid SMS or switch existing documents to cloud storage.</b> Connection checks, document migration and activation must finish first. This prevents existing uploaded photos from becoming unavailable. Your current preview stays usable.</p><p><a href="http://127.0.0.1:8081/phone-login">Open SAFAR</a></p></main><script nonce="${nonce}">document.querySelectorAll('form').forEach(form=>form.addEventListener('submit',async event=>{event.preventDefault();const button=form.querySelector('button'),status=form.querySelector('.status');button.disabled=true;const data=Object.fromEntries(new FormData(form));data.kind=form.dataset.kind;try{const pending=fetch('${path}/save',{method:'POST',headers:{'Content-Type':'application/json','X-Setup-Token':'${nonce}'},body:JSON.stringify(data)});for(const input of form.querySelectorAll('input[type=password]'))input.value='';for(const key of ['token','access','secret'])if(data[key])data[key]='';const response=await pending;const result=await response.json();if(!response.ok)throw Error(result.error);status.textContent=result.message;}catch(error){status.textContent=error.message;}finally{button.disabled=false;}}));</script></body></html>`;}
export async function startProviderSetup(port=8092) {
 const nonce=randomBytes(24).toString('hex'),path=`/setup/${randomBytes(24).toString('hex')}`;let origin='',saving=false;
 const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`);
  const send=(status:number,body:unknown)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body));};
  if(req.headers.host!==new URL(origin).host||req.headers['sec-fetch-site']==='cross-site')return send(403,{error:'Open setup directly on this computer.'});
  if(req.method==='GET'&&req.url===path){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(page(nonce,path));return;}
  if(req.method!=='POST'||req.url!==`${path}/save`)return send(404,{error:'Not found.'});
  if(req.headers.origin!==origin||req.headers['x-setup-token']!==nonce||req.headers['content-type']!=='application/json')return send(403,{error:'Reload this local setup page.'});
  if(saving)return send(409,{error:'A save is already running.'});saving=true;
  try {
   let body='';for await(const chunk of req){body+=chunk.toString();if(Buffer.byteLength(body)>8192)return send(413,{error:'Request too large.'});}
   const input=schema.parse(JSON.parse(body));body='';
   const values:Record<string,string>=input.kind==='sms'?{TWILIO_ACCOUNT_SID:input.sid,TWILIO_AUTH_TOKEN:input.token,TWILIO_FROM:input.sender}:{S3_ENDPOINT:input.endpoint,S3_REGION:input.region,S3_BUCKET:input.bucket,S3_ACCESS_KEY:input.access,S3_SECRET_KEY:input.secret,S3_FORCE_PATH_STYLE:'true'};
   const file=resolve('server/.env');const current=await readFile(file,'utf8');const pending=resolve(`server/.provider-save-${randomBytes(8).toString('hex')}`);
   await writeFile(pending,mergeProviderEnv(current,values),{flag:'wx',mode:0o600});await rename(pending,file);
   send(200,{message:'Credentials saved privately in server/.env. Connection testing and activation are still pending; preview mode is unchanged.'});
  } catch {send(400,{error:'Check the required fields and credential format. No credentials are returned or logged.'});}finally{saving=false;}
 });
 server.requestTimeout=30000;server.headersTimeout=10000;await new Promise<void>((done,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',done);});origin=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
 const timer=setTimeout(()=>server.close(),60*60*1000);timer.unref();server.on('close',()=>clearTimeout(timer));return {server,url:`${origin}${path}`};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
 startProviderSetup().then(s=>console.log(`SAFAR provider setup: ${s.url}\nLocal only; closes after one hour. No SMS or cloud connection is activated by saving keys.`)).catch(()=>{console.error('Provider setup could not start. Check port 8092.');process.exitCode=1;});
}
