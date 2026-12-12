// Local operator tool. Never import this file into the Expo application.
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createClient } from '@supabase/supabase-js';

const projectRef = 'flkbhtpoknzeazussttk';
export const projectUrl = `https://${projectRef}.supabase.co`;
const keysUrl = `https://supabase.com/dashboard/project/${projectRef}/settings/api-keys`;
const authOptions = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

class SetupError extends Error {}

function check(result, message) {
  if (result.error) throw new SetupError(message);
  return result.data;
}

export function validateSecret(secret) {
  if (typeof secret !== 'string' || secret.length > 4096) return false;
  if (/^sb_secret_[A-Za-z0-9_-]{20,}$/.test(secret)) return true;
  try {
    const claims = JSON.parse(Buffer.from(secret.split('.')[1], 'base64url').toString());
    return claims.role === 'service_role' && claims.ref === projectRef;
  } catch {
    return false;
  }
}

export async function provisionAdmin(secret, publicKey, makeClient = createClient) {
  if (!validateSecret(secret)) {
    throw new SetupError('SAFAR project ki Secret key ya legacy service_role key paste karein. Publishable / anon key se admin account nahi ban sakta.');
  }
  const options = {
    auth: authOptions,
    global: { fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15000) }) },
  };
  const admin = makeClient(projectUrl, secret, options);
  const login = makeClient(projectUrl, publicKey, options);
  let createdId;
  let stage = 'Supabase se connection nahi ho saka. Internet aur project status check karein.';
  let loggedIn = false;
  try {
    check(await admin.auth.admin.listUsers({ page: 1, perPage: 1 }), 'Key accept nahi hui. Isi SAFAR project ki Secret key use karein.');
    check(await admin.from('profiles').select('id,is_admin', { head: true }).limit(0), 'SAFAR profiles table / is_admin column available nahi. Pehli migration complete karein.');
    check(await admin.from('driver_applications').select('id', { head: true }).limit(0), 'Driver applications table available nahi. SAFAR migrations complete karein.');
    const password = `Safar!${randomBytes(18).toString('base64url')}7a`;
    let email = 'admin@safar.test';
    stage = 'Auth account create nahi ho saka. Supabase Authentication settings / logs check karein.';
    const attributes = () => ({
      email, password, email_confirm: true,
      user_metadata: { full_name: 'SAFAR Test Admin' },
      app_metadata: { safar_test_admin: true },
    });
    let created = await admin.auth.admin.createUser(attributes());
    if (['email_exists', 'user_already_exists'].includes(created.error?.code)) {
      // Never change the password or role of an account that already exists.
      email = `admin-${randomBytes(6).toString('hex')}@safar.test`;
      created = await admin.auth.admin.createUser(attributes());
    }
    const data = check(created, stage);
    createdId = data?.user?.id;
    if (!createdId) throw new SetupError(stage);
    stage = 'Account bana, lekin admin profile set nahi ho saki. Database permissions check karein.';
    const profile = check(await admin.from('profiles').upsert({
      id: createdId, full_name: 'SAFAR Test Admin', is_admin: true,
    }, { onConflict: 'id' }).select('id,is_admin').single(), stage);
    if (!profile?.is_admin || profile.id !== createdId) throw new SetupError(stage);
    stage = 'Password login check fail hua. Email/password provider aur public API key check karein.';
    const signedIn = check(await login.auth.signInWithPassword({ email, password }), stage);
    loggedIn = Boolean(signedIn?.session);
    if (!loggedIn || signedIn.user?.id !== createdId) throw new SetupError(stage);
    stage = 'Login hua, lekin admin access verify nahi ho saka. SAFAR database policies check karein.';
    const ownProfile = check(await login.from('profiles').select('id,is_admin').eq('id', createdId).single(), stage);
    const isAdmin = check(await login.rpc('is_safar_admin'), stage);
    if (!ownProfile?.is_admin || isAdmin !== true) throw new SetupError(stage);
    check(await login.from('driver_applications').select('id', { head: true }).limit(0), stage);
    return { email, password };
  } catch (error) {
    let message = error instanceof SetupError ? error.message : stage;
    if (createdId) {
      try {
        const removed = await admin.auth.admin.deleteUser(createdId);
        if (removed.error) throw new Error('cleanup failed');
        message += ' Adhoora naya account remove kar diya gaya; dobara try kar sakte hain.';
      } catch {
        message += ` Adhoora naya account remove nahi hua (ID: ${createdId}). Supabase Authentication > Users mein check karein.`;
      }
    }
    throw new SetupError(message);
  } finally {
    if (loggedIn) await login.auth.signOut({ scope: 'local' }).catch(() => {});
  }
}

function setupPage(nonce, basePath) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>SAFAR Admin Setup</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{margin:0;background:#f4f5ef;color:#19372c;font:16px/1.6 system-ui,sans-serif;padding:36px 18px}main{max-width:620px;margin:5vh auto;background:white;border:1px solid #dfe5dc;border-radius:24px;padding:32px}header{font-weight:900;letter-spacing:5px;color:#147b5f}h1{font-size:30px;line-height:1.2}p{color:#5b7065}a{color:#087657}label{display:block;font-weight:700;margin-top:24px}input{width:100%;padding:14px;margin:8px 0 16px;border:1px solid #bacbbf;border-radius:10px;font:inherit}button,.open{display:block;width:100%;padding:15px;border:0;border-radius:10px;background:#11775b;color:white;font:700 16px system-ui;cursor:pointer;text-align:center;text-decoration:none}button:disabled{opacity:.6;cursor:wait}#status{white-space:pre-wrap}code{overflow-wrap:anywhere;background:#eff4ed;padding:10px;display:block;border-radius:8px;user-select:all}small{color:#65796d}[hidden]{display:none!important}
</style>
<main><header>SAFAR</header><h1>Apna admin account banayein</h1>
<p>Sirf ek key paste karein. Account banana, admin access dena aur login check automatic hoga.</p>
<form id="setup" autocomplete="off">
<p><a href="${keysUrl}" target="_blank" rel="noreferrer noopener">Supabase API Keys kholein ↗</a><br><b>Secret keys</b> se key copy karein. Legacy <b>service_role</b> key bhi chalegi.</p>
<label for="secret">Supabase Secret key</label><input id="secret" type="password" required autocomplete="off" spellcheck="false" maxlength="4096" placeholder="sb_secret_...">
<small>Yeh local setup hai. Key files, browser storage ya SAFAR app mein save nahi hogi. Isay chat mein paste na karein.</small>
<p><button id="submit" type="submit">Create admin account</button></p></form>
<p id="status" role="status" aria-live="polite"></p>
<section id="result" hidden><h2>Admin account tayyar hai</h2><p>Email/password login aur admin access verify ho gaye.</p>
<label>Email</label><code id="email"></code><label>Password</label><code id="password"></code>
<p>Yeh login details save kar lein. SAFAR mein sign in karke <b>Admin</b> kholein. Password badalne ke liye <b>Password</b> button use karein.</p>
<a class="open" href="http://127.0.0.1:8081/" target="_blank" rel="noreferrer noopener">Open SAFAR</a>
<p><small>Test email par inbox / password recovery nahi hai. Password save karna zaroori hai.</small></p></section></main>
<script nonce="${nonce}">
document.getElementById('setup').addEventListener('submit', async (event) => {
 event.preventDefault();
 const button = document.getElementById('submit');
 const input = document.getElementById('secret');
 const status = document.getElementById('status');
 let secret = input.value.trim(); input.value = ''; button.disabled = true;
 status.textContent = 'Account ban raha hai aur login check ho raha hai…';
 try {
   const pending = fetch('${basePath}/create', {method:'POST',headers:{'Content-Type':'application/json','X-Setup-Token':'${nonce}'},body:JSON.stringify({secret})});
   secret = '';
   const response = await pending;
   const result = await response.json();
   if (!response.ok) throw new Error(result.error || 'Setup failed.');
   document.getElementById('email').textContent = result.email;
   document.getElementById('password').textContent = result.password;
   document.getElementById('setup').hidden = true;
   document.getElementById('result').hidden = false;
   status.textContent = '';
 } catch (error) { status.textContent = error.message; button.disabled = false; }
 finally { secret = ''; }
});
</script></html>`;
}

export async function startSetup({ publicKey, port = 8090, provision = provisionAdmin, ttlMs = 30 * 60 * 1000 } = {}) {
  const nonce = randomBytes(24).toString('hex');
  const basePath = `/setup/${randomBytes(24).toString('hex')}`;
  let busy = false;
  let finished = false;
  let origin;
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`);
    const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.headers.host !== new URL(origin).host) return send(403, { error: 'Invalid host.' });
    if (req.headers['sec-fetch-site'] === 'cross-site') return send(403, { error: 'Open setup directly on this computer.' });
    if (req.method === 'GET' && req.url === basePath) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(setupPage(nonce, basePath));
    }
    if (req.method !== 'POST' || req.url !== `${basePath}/create`) return send(404, { error: 'Not found.' });
    if (req.headers.origin !== origin || req.headers['x-setup-token'] !== nonce || req.headers['content-type'] !== 'application/json') {
      return send(403, { error: 'Invalid setup request. Reload the local setup page.' });
    }
    if (busy || finished) return send(409, { error: finished ? 'Account already created. Save the displayed credentials.' : 'Setup is already running.' });
    busy = true;
    try {
      let body = '';
      for await (const chunk of req) {
        body += chunk.toString();
        if (Buffer.byteLength(body) > 8192) { send(413, { error: 'Request too large.' }); return; }
      }
      let input;
      try { input = JSON.parse(body); } catch { return send(400, { error: 'Invalid request.' }); }
      body = '';
      if (!validateSecret(input?.secret)) return send(400, { error: 'SAFAR project ki Secret / service_role key paste karein; public key nahi.' });
      const resultPromise = provision(input.secret, publicKey);
      input.secret = '';
      const result = await resultPromise;
      finished = true;
      send(200, result);
      console.log(`SAFAR admin created and verified: ${result.email}. Password is shown only on the local setup page.`);
    } catch (error) {
      send(400, { error: error instanceof SetupError ? error.message : 'Setup connection failed. Please try again.' });
    } finally { busy = false; }
  });
  server.requestTimeout = 120000;
  server.headersTimeout = 15000;
  await new Promise((yes, no) => { server.once('error', no); server.listen(port, '127.0.0.1', yes); });
  origin = `http://127.0.0.1:${server.address().port}`;
  const timer = setTimeout(() => server.close(), ttlMs);
  timer.unref();
  server.once('close', () => clearTimeout(timer));
  return { server, url: `${origin}${basePath}` };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const env = parseEnv(await readFile(new URL('../.env', import.meta.url), 'utf8'));
    if (env.EXPO_PUBLIC_SUPABASE_URL?.replace(/\/$/, '') !== projectUrl || !env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY) {
      throw new Error('SAFAR .env must contain the expected project URL and public key.');
    }
    let setup;
    try { setup = await startSetup({ publicKey: env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY }); }
    catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
      setup = await startSetup({ publicKey: env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY, port: 0 });
    }
    console.log(`SAFAR admin setup: ${setup.url}`);
    console.log('Local only. Paste the project Secret key into this page, not chat. Setup closes after 30 minutes.');
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Could not start setup.');
    process.exitCode = 1;
  }
}
