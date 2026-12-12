// Operator diagnostics. Never sends SMS; the optional storage probe removes its test object.
import dotenv from 'dotenv';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {S3Client,HeadBucketCommand,PutObjectCommand,GetObjectCommand,DeleteObjectCommand} from '@aws-sdk/client-s3';
import {loadConfig} from '../src/config.js';
import {encrypt} from '../src/encryption.js';
dotenv.config({path:'server/.env',override:true,quiet:true});
async function main(){
 const config=loadConfig();let pending=false;
 if(!config.TWILIO_ACCOUNT_SID||!config.TWILIO_AUTH_TOKEN||!config.TWILIO_FROM){console.log('SMS: pending — Twilio Account SID, Auth Token and approved sender are missing.');pending=true;}
 else {
  try {const response=await fetch(`https://api.twilio.com/2010-04-01/Accounts/${config.TWILIO_ACCOUNT_SID}.json`,{headers:{Authorization:`Basic ${Buffer.from(`${config.TWILIO_ACCOUNT_SID}:${config.TWILIO_AUTH_TOKEN}`).toString('base64')}`},signal:AbortSignal.timeout(15000)});
   if(!response.ok)throw Error();const account=await response.json() as {status?:string};if(account.status!=='active')throw Error();console.log('SMS: account credentials accepted. No SMS was sent; approved sender, Pakistan delivery and a real recipient still need verification.');
  }catch{console.log('SMS: account check failed. Check account credentials/status and connectivity.');pending=true;}
 }
 if(!config.S3_ACCESS_KEY||!config.S3_SECRET_KEY||config.S3_ACCESS_KEY==='safar-local'||!config.S3_ENDPOINT||new URL(config.S3_ENDPOINT).protocol!=='https:'){
  console.log('Storage: pending — configure the HTTPS endpoint, region, private bucket and real S3 credentials.');pending=true;
 }else{
  const client=new S3Client({endpoint:config.S3_ENDPOINT,region:config.S3_REGION,forcePathStyle:config.S3_FORCE_PATH_STYLE,credentials:{accessKeyId:config.S3_ACCESS_KEY,secretAccessKey:config.S3_SECRET_KEY},maxAttempts:1,requestHandler:{requestTimeout:15000,connectionTimeout:5000}});
  const key=`documents/_connection_check/${randomBytes(16).toString('hex')}`;let uploaded=false;
  try {
   await client.send(new HeadBucketCommand({Bucket:config.S3_BUCKET}));
   if(!process.argv.includes('--storage-write-test'))console.log('Storage: authenticated bucket access accepted. Run with --storage-write-test to verify upload/read/private access and cleanup.');
   else {
    const encrypted=encrypt(config.DATA_ENCRYPTION_KEY,Buffer.from('SAFAR non-personal connection test'),key);
    await client.send(new PutObjectCommand({Bucket:config.S3_BUCKET,Key:key,Body:encrypted,ContentType:'application/octet-stream',IfNoneMatch:'*'}));uploaded=true;
    const response=await client.send(new GetObjectCommand({Bucket:config.S3_BUCKET,Key:key}));const saved=Buffer.from(await response.Body!.transformToByteArray());if(saved.length!==encrypted.length||!timingSafeEqual(saved,encrypted))throw Error();
    const endpoint=new URL(config.S3_ENDPOINT);const base=endpoint.hostname.endsWith('.storage.supabase.co')?new URL(`https://${endpoint.hostname.replace('.storage.supabase.co','.supabase.co')}/storage/v1/object/public/`):new URL(endpoint.toString().replace(/\/?$/,'/'));
    const anonymous=await fetch(new URL(`${encodeURIComponent(config.S3_BUCKET)}/${key}`,base),{signal:AbortSignal.timeout(15000),redirect:'error'});
    if(![400,401,403,404].includes(anonymous.status))throw Error();
    console.log('Storage: encrypted upload/read matched and unauthenticated probe was denied. Removing connection-test object.');
   }
  }catch{console.log('Storage: connection/private-access check failed. Check endpoint, region, private bucket and credentials.');pending=true;}
  finally{if(uploaded){try{await client.send(new DeleteObjectCommand({Bucket:config.S3_BUCKET,Key:key}));}catch{console.log('Storage: test-object cleanup failed. Remove the non-personal documents/_connection_check object in the bucket.');pending=true;}}client.destroy();}
 }
 console.log('Provider mode was not changed. Existing local documents and preview remain available.');if(pending)process.exitCode=2;
}
main().catch(()=>{console.error('Provider diagnostics could not run. Check server environment configuration. No secrets were logged.');process.exitCode=1;});
