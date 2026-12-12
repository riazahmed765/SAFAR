import {spawn,spawnSync} from 'node:child_process';
import {existsSync,mkdirSync,openSync,closeSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {setupAndroid} from './setup-android.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const sdk=process.env.ANDROID_HOME||join(process.env.LOCALAPPDATA||'','Android','Sdk');
const studio=join(process.env.ProgramFiles||'C:\\Program Files','Android','Android Studio');
const java=join(studio,'jbr');
const adb=join(sdk,'platform-tools','adb.exe');
const emulator=join(sdk,'emulator','emulator.exe');
const env={...process.env,JAVA_HOME:java,ANDROID_HOME:sdk,ANDROID_SDK_ROOT:sdk,EXPO_PUBLIC_API_URL:'http://127.0.0.1:4000',PATH:`${join(java,'bin')};${join(sdk,'platform-tools')};${process.env.PATH||''}`};
const logDir=join(root,'.local','android-launch');mkdirSync(logDir,{recursive:true});
function output(command,args){
 const result=spawnSync(command,args,{cwd:root,env,encoding:'utf8',windowsHide:true,timeout:15000});
 if(result.error||result.status!==0)throw new Error(result.error?.message||result.stderr||`${command} failed`);
 return result.stdout.trim();
}
function background(command,args,name,visible=false){
 const log=openSync(join(logDir,`${name}.log`),'a');
 const child=spawn(command,args,{cwd:root,env,detached:true,windowsHide:!visible,stdio:['ignore',log,log]});
 child.on('error',error=>console.error(`${name}: ${error.message}`));child.unref();closeSync(log);return child;
}
async function accelerationReady(){
 const check=()=>spawnSync(emulator,['-accel-check'],{env,encoding:'utf8',windowsHide:true,timeout:15000});
 const ready=result=>/^0\s*$/m.test(result.stdout||'');
 if(ready(check()))return;
 const installer=join(sdk,'extras','google','Android_Emulator_Hypervisor_Driver','silent_install.bat');
 if(!existsSync(installer))throw new Error('Install Android Emulator Hypervisor Driver through Android Studio SDK Manager.');
 console.log('Installing the official Android emulator driver. Click Yes if Windows asks for permission.');
 const child=spawn(process.env.ComSpec||'cmd.exe',['/d','/c',installer],{cwd:resolve(installer,'..'),env,stdio:'inherit',windowsHide:true});
 await new Promise((ok,fail)=>{child.on('error',fail);child.on('exit',ok);});
 for(let n=0;n<30;n++){if(ready(check()))return;await delay(2000);}
 throw new Error('Windows emulator driver is not active. Complete its installation, restart Windows if requested, then run npm run android:safar again.');
}
async function apiReady(){try{return (await fetch('http://127.0.0.1:4000/health/ready',{signal:AbortSignal.timeout(2000)})).ok;}catch{return false;}}
async function main(){
 if(!existsSync(adb)||!existsSync(join(java,'bin','java.exe')))throw new Error('Android SDK or Android Studio Java was not found.');
 if(process.argv.includes('--studio')){
  const exe=join(studio,'bin','studio64.exe');
  if(!existsSync(exe))throw new Error('Android Studio launcher was not found.');
  background(exe,[join(root,'android')],'studio',true);console.log('Opened SAFAR in Android Studio.');return;
 }
 await accelerationReady();
 await setupAndroid(env);
 if(!await apiReady()){
  console.log('Starting SAFAR backend…');
  background(process.execPath,[join(root,'node_modules','tsx','dist','cli.mjs'),'--env-file=server/.env','server/dev/local.ts'],'api');
  let ready=false;for(let n=0;n<30;n++){if(await apiReady()){ready=true;break;}await delay(2000);}
  if(!ready)throw new Error(`SAFAR backend did not start. See ${join(logDir,'api.log')}`);
 }
 let devices=output(adb,['devices']).split(/\r?\n/).map(line=>line.match(/^(\S+)\s+device$/)?.[1]).filter(Boolean);
 if(!devices.length){
  const avds=output(emulator,['-list-avds']).split(/\r?\n/).filter(name=>/^[\w.-]+$/.test(name));
  const avd=avds.find(name=>name==='SAFAR_API_36')||avds[0];
  if(!avd)throw new Error('No Android emulator is installed. Create a virtual device in Android Studio Device Manager.');
  console.log(`Starting emulator ${avd}…`);background(emulator,['-avd',avd], 'emulator',true);
  for(let n=0;n<90;n++){
   devices=output(adb,['devices']).split(/\r?\n/).map(line=>line.match(/^(\S+)\s+device$/)?.[1]).filter(Boolean);
   if(devices.length)break;await delay(2000);
  }
 }
 const device=devices[0];if(!device)throw new Error(`Emulator did not connect. See ${join(logDir,'emulator.log')}`);
 console.log(`Waiting for Android ${device} to finish booting…`);
 let booted=false;for(let n=0;n<90;n++){try{if(output(adb,['-s',device,'shell','getprop','sys.boot_completed'])==='1'){booted=true;break;}}catch{}await delay(2000);}
 if(!booted)throw new Error('Android is still booting. Wait, then run this command again.');
 for(const port of [4000,8082])output(adb,['-s',device,'reverse',`tcp:${port}`,`tcp:${port}`]);
 console.log('Building and opening SAFAR. Keep this terminal open for updates.');
 const cli=spawn(process.execPath,[join(root,'node_modules','expo','bin','cli'),'run:android','--device',device,'--port','8082'],{cwd:root,env,stdio:'inherit',windowsHide:true});
 await new Promise((ok,fail)=>{cli.on('error',fail);cli.on('exit',code=>code===0?ok():fail(new Error(`Android build exited with code ${code}`)));});
}
main().catch(error=>{console.error(`SAFAR Android: ${error.message}`);process.exitCode=1;});
