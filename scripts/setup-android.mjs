import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdir,readFile,writeFile,open,stat,unlink} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
const root=fileURLToPath(new URL('../',import.meta.url));
const folder=join(root,'.local','android-setup');
const toolsUrl='https://dl.google.com/android/repository/commandlinetools-win-15859902_latest.zip';
const toolsHash='90ae805d20434428bffcb699c290860f19bb5f66a67e6b330067e3de801fb04a';
const image='system-images;android-36;default;x86_64';

async function downloadTools(path){
 const digest=async()=>createHash('sha256').update(await readFile(path)).digest('hex');
 if(existsSync(path)&&(await stat(path)).size===155643188&&await digest()===toolsHash)return;
 const size=155643188,chunk=1024*1024,parts=Math.ceil(size/chunk);let next=0,done=0;
 const partDir=join(folder,'tools-parts');await mkdir(partDir,{recursive:true});
 console.log('Downloading official Android tools (156 MB; resumable)…');
 async function worker(){while(next<parts){
  const index=next++,start=index*chunk,end=Math.min(size-1,start+chunk-1),part=join(partDir,String(index));
  if(!existsSync(part)||(await stat(part)).size!==end-start+1){
   let lastError;for(let attempt=0;attempt<3;attempt++){try{
    const response=await fetch(toolsUrl,{headers:{Range:`bytes=${start}-${end}`},signal:AbortSignal.timeout(180000)});
    if(response.status!==206)throw new Error(`Android download returned HTTP ${response.status}`);
    const bytes=new Uint8Array(await response.arrayBuffer());if(bytes.length!==end-start+1)throw new Error('Incomplete Android tools download');
    await writeFile(part,bytes);lastError=null;break;
   }catch(error){lastError=error;await delay(1000);}}if(lastError)throw lastError;
  }
  done++;console.log(`Android tools: ${done}/${parts} parts`);
 }}
 await Promise.all(Array.from({length:2},worker));
 const handle=await open(path,'w');try{for(let n=0;n<parts;n++)await handle.write(await readFile(join(partDir,String(n))));}finally{await handle.close();}
 if(await digest()!==toolsHash)throw new Error('Android tools checksum verification failed.');
}
function run(command,args,env,input){return new Promise((ok,fail)=>{
 const child=spawn(command,args,{cwd:root,env,windowsHide:true,shell:command.endsWith('.bat'),stdio:[input===undefined?'inherit':'pipe','inherit','inherit']});
 if(input!==undefined)child.stdin.end(input);child.on('error',fail);child.on('exit',code=>code===0?ok():fail(new Error(`Android SDK command exited with code ${code}`)));
});}
export async function setupAndroid(env){
 await mkdir(folder,{recursive:true});const lock=join(folder,'install.lock');
 while(existsSync(lock)){
  let alive=false;try{process.kill(Number(await readFile(lock,'utf8')),0);alive=true;}catch{}
  if(!alive){await unlink(lock);break;}
  console.log('Android setup is already downloading. Waiting for it to finish…');await delay(10000);
 }
 const lockFile=await open(lock,'wx');await lockFile.writeFile(String(process.pid));await lockFile.close();
 try{
  const sdk=env.ANDROID_HOME,tools=join(sdk,'cmdline-tools','latest'),manager=join(tools,'bin','sdkmanager.bat');
  if(!existsSync(manager)){
   const zip=join(folder,'commandlinetools.zip');await downloadTools(zip);
   const unpack=join(folder,'verified-tools');
   await run('powershell.exe',['-NoProfile','-Command',`Expand-Archive -LiteralPath '${zip.replaceAll("'","''")}' -DestinationPath '${unpack.replaceAll("'","''")}' -Force; New-Item -ItemType Directory -Force -Path '${join(sdk,'cmdline-tools').replaceAll("'","''")}' | Out-Null; Copy-Item -LiteralPath '${join(unpack,'cmdline-tools').replaceAll("'","''")}' -Destination '${tools.replaceAll("'","''")}' -Recurse`],env);
  }
  if(!existsSync(join(sdk,'system-images','android-36','default','x86_64','source.properties'))){
   console.log('Installing the Android 16 emulator image. This first download is about 844 MB.');
   await run(manager,[`--sdk_root=${sdk}`,'--install',image],env);
  }
  const avdHome=env.ANDROID_AVD_HOME||join(homedir(),'.android','avd'),config=join(avdHome,'SAFAR_API_36.avd','config.ini');
  if(!existsSync(config)){
   await run(join(tools,'bin','avdmanager.bat'),['create','avd','--name','SAFAR_API_36','--package',image],env,'no\n');
   let text=await readFile(config,'utf8');for(const [key,value] of Object.entries({'hw.ramSize':'2048','vm.heapSize':'256','hw.keyboard':'yes'})){
    const expression=new RegExp(`^${key.replaceAll('.','\\.')}=.*$`,'m');text=expression.test(text)?text.replace(expression,`${key}=${value}`):`${text.trimEnd()}\n${key}=${value}\n`;
   }await writeFile(config,text);
  }
  console.log('SAFAR Android emulator is ready.');
 }finally{await unlink(lock).catch(()=>{});}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const java=join(process.env.ProgramFiles||'C:\\Program Files','Android','Android Studio','jbr');
 const env={...process.env,JAVA_HOME:java,ANDROID_HOME:process.env.ANDROID_HOME||join(process.env.LOCALAPPDATA||'','Android','Sdk'),PATH:`${join(java,'bin')};${process.env.PATH||''}`};
 setupAndroid(env).catch(error=>{console.error(error.message);process.exitCode=1;});
}
