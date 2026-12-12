import { readFile, writeFile, access } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { parseEnv } from 'node:util';
const root = new URL('../', import.meta.url);
async function createOnce(path, content) {
  try { await access(new URL(path, root)); return; } catch {}
  await writeFile(new URL(path, root), content, { flag: 'wx', mode: 0o600 });
  console.log(`Created ${path}; values are not printed.`);
}
let template = await readFile(new URL('server/.env.example', root), 'utf8');
for (const token of ['DATABASE_PASSWORD', 'REDIS_PASSWORD', 'JWT_SECRET', 'OTP_SECRET', 'ENCRYPTION_KEY', 'STORAGE_SECRET']) {
  template = template.replaceAll(`GENERATE_${token}`, randomBytes(32).toString('hex'));
}
await createOnce('server/.env', template);
// Reuse only the existing project's PUBLIC connection settings; no private key is needed.
try {
  const appEnv=parseEnv(await readFile(new URL('.env',root),'utf8'));
  let serverText=await readFile(new URL('server/.env',root),'utf8');const serverEnv=parseEnv(serverText);
  for(const [key,value] of Object.entries({SUPABASE_URL:appEnv.EXPO_PUBLIC_SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY:appEnv.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY})){
    if(!serverEnv[key]&&value){const line=key+'='+JSON.stringify(value);const pattern=new RegExp('^'+key+'=.*$','m');serverText=pattern.test(serverText)?serverText.replace(pattern,()=>line):serverText.trimEnd()+'\n'+line+'\n';}
  }
  await writeFile(new URL('server/.env',root),serverText,{mode:0o600});
}catch{console.log('Existing public Supabase connection settings were not available; configure them in server/.env for admin linking.');}
await createOnce('admin/.env.local', await readFile(new URL('admin/.env.example', root), 'utf8'));
console.log('Existing environment files were preserved. Start infrastructure, then apply migrations.');
