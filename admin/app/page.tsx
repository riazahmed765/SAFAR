'use client';
import { useEffect, useMemo, useState } from 'react';
import VerificationWorkspace from './VerificationWorkspace';
import FinanceWorkspace from './FinanceWorkspace';
import ReportsWorkspace from './ReportsWorkspace';
import RatingsWorkspace from './RatingsWorkspace';
import AccountsWorkspace from './AccountsWorkspace';
import { createSessionClient, messages, resolveApiUrl, type Locale, type PublicUser } from '@safar/shared';

const message = (error: unknown) => error instanceof Error ? error.message : 'Could not connect. Please try again.';
const modules = [ ['Live rides', 'Phase 4'], ['Pick & Drop', 'Phase 5'] ];

export default function AdminPage() {
  const [workspace,setWorkspace]=useState<'finance'|'drivers'|'profiles'|'accounts'|'reports'|'ratings'>('finance');
  const workspaceNames={finance:'Wallets & commissions',drivers:'Driver verification',profiles:'Profile update requests',accounts:'Account directory',reports:'Reports / Print',ratings:'Passenger ratings'};
  const [locale, setLocale] = useState<Locale>('en');
  const [email,setEmail]=useState('admin@safar.test');
  const [password,setPassword]=useState('');
  const [user, setUser] = useState<PublicUser | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const copy = messages[locale];
  const session = useMemo(() => createSessionClient(resolveApiUrl(process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000', typeof window !== 'undefined' ? window.location.hostname : undefined), 'ADMIN_WEB'), []);
  useEffect(() => {
    const unsubscribe = session.subscribe(setUser);
    void session.restore().catch((reason) => setError(message(reason))).finally(() => setReady(true));
    return unsubscribe;
  }, [session]);

  async function signInAdmin(){setBusy(true);setError('');const typedPassword=password;setPassword('');try{await session.adminPassword(email.trim().toLowerCase(),typedPassword);}catch(reason){setError(message(reason));}finally{setBusy(false);}}

  async function logout() { setBusy(true); try { await session.logout(); } catch (reason) { setError(message(reason)); } finally { setBusy(false); } }

  return <main dir={locale === 'ur' ? 'rtl' : 'ltr'}>
    <header className="topbar"><a className="brand" href="/"><img className="brand-mark" src="/safar-logo.png" alt="SAFAR سفر"/><span>SAFAR<small>OPERATIONS</small></span></a><div className="header-actions"><button className="quiet" onClick={() => setLocale(locale === 'en' ? 'ur' : 'en')}>{copy.language}</button>{user ? <button className="quiet" onClick={() => void logout()} disabled={busy}>{copy.signOut}</button> : <span className="pill">Admin access</span>}</div></header>
    {!ready ? <div className="loading" role="status">Opening SAFAR…</div> : !user ? <section className="login-grid">
      <div className="intro"><p className="eyebrow">SAFAR ADMINISTRATION</p><h1>{locale === 'ur' ? 'ہر سفر کے پیچھے، آپ کی نگرانی۔' : 'A clear view of every journey.'}</h1><p>{locale === 'ur' ? 'اپنے موجودہ سفر ایڈمن ای میل اور پاس ورڈ سے سائن ان کریں۔' : 'Use your existing SAFAR admin email and password.'}</p><div className="intro-note"><span>01</span><div><strong>Secure account access</strong><p>Your verified SAFAR account and admin access checks protect this panel.</p></div></div></div>
      <form className="login-card" onSubmit={(event) => { event.preventDefault(); void signInAdmin(); }}>
        <p className="eyebrow">WELCOME BACK</p><h2>{locale === 'ur' ? 'ایڈمن سائن ان' : 'Administrator sign in'}</h2>
        <label htmlFor="admin-email">Email</label><input id="admin-email" dir="ltr" type="email" autoComplete="username" value={email} disabled={busy} onChange={event=>setEmail(event.target.value)} required maxLength={254}/>
        <label htmlFor="admin-password">Password</label><input id="admin-password" type="password" autoComplete="current-password" value={password} disabled={busy} onChange={event=>setPassword(event.target.value)} required maxLength={1024}/>
        {error ? <p className="error" role="alert">{error}</p> : null}
        <button className="primary login-submit" type="submit" disabled={busy}>{busy?'Signing in…':'Sign in to Admin Panel'}</button>
        <p className="fine-print">Your existing SAFAR admin account opens verification, wallets and profile requests here.</p>
      </form>
    </section> : !user.roles.includes('ADMIN') ? <section className="login-card denied"><h1>Admin access required</h1><p>This account does not have administrator access.</p><button className="primary" onClick={() => void logout()}>Sign out</button></section> : <div className="dashboard">
      <aside><p className="eyebrow">WORKSPACE</p>{(Object.keys(workspaceNames) as (keyof typeof workspaceNames)[]).map(k=><button key={k} className={workspace===k?'nav-active quiet':'quiet'} onClick={()=>setWorkspace(k)}>{workspaceNames[k]}</button>)}{modules.map(([name, phase]) => <div className="nav-pending" key={name}><span>{name}</span><small>{phase}</small></div>)}</aside>
      <section className="content"><div className="page-heading"><div><p className="eyebrow">SAFAR OPERATIONS</p><h1>Welcome, {user.fullName || 'administrator'}.</h1><p>Verified sign-in · {user.email||user.phone}</p></div><span className="pill">Wallets & verification</span></div>
        <nav className="workspace-navigation" aria-label="Admin workspace">{(Object.keys(workspaceNames) as (keyof typeof workspaceNames)[]).map(k=><button key={k} className={`quiet ${workspace===k?'active':''}`} onClick={()=>setWorkspace(k)}>{workspaceNames[k]}</button>)}</nav>
        {workspace==='finance'?<FinanceWorkspace session={session}/>:workspace==='drivers'||workspace==='profiles'?<VerificationWorkspace key={workspace} session={session} initialTab={workspace==='profiles'?'requests':'drivers'}/>:null}
        {workspace==='ratings'?<RatingsWorkspace session={session}/>:null}
        {workspace==='reports'?<ReportsWorkspace session={session}/>:null}
        {error ? <p className="error" role="alert">{error}</p> : null}
        {workspace==='accounts'?<AccountsWorkspace session={session}/>:null}
      </section>
    </div>}
  </main>;
}
