'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import type {PublicUser,SessionClient} from '@safar/shared';

export default function AccountsWorkspace({session}:{session:SessionClient}){
 const [rows,setRows]=useState<PublicUser[]>([]),[cursor,setCursor]=useState<string|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 const [editing,setEditing]=useState<PublicUser|null>(null),[status,setStatus]=useState('ACTIVE'),[reason,setReason]=useState('');
 const loaded=useRef(100),inFlight=useRef(false);
 const refresh=useCallback(async()=>{
  if(inFlight.current)return;inFlight.current=true;
  try{
   let next:string|null=null;const items:PublicUser[]=[];
   do{const page: {items:PublicUser[];nextCursor:string|null}=await session.get(`/v1/admin/users?limit=100${next?`&cursor=${next}`:''}`);items.push(...page.items);next=page.nextCursor;}while(next&&items.length<loaded.current);
   setRows(items);setCursor(next);
  }finally{inFlight.current=false;}
 },[session]);
 useEffect(()=>{const load=()=>void refresh().catch(e=>setError(e.message));load();const timer=setInterval(load,5000);window.addEventListener('focus',load);return()=>{clearInterval(timer);window.removeEventListener('focus',load);};},[refresh]);
 async function save(){
  if(!editing)return;setBusy(true);setError('');setNotice('');
  try{const result=await session.post<{user:PublicUser}>(`/v1/admin/users/${editing.id}/status`,{status,expectedStatus:editing.status,reason});setRows(old=>old.map(row=>row.id===result.user.id?result.user:row));setEditing(null);setReason('');setNotice(`${result.user.fullName||result.user.email||'Account'}: ${result.user.status}. The member app updates automatically.`);await refresh();}
  catch(e){setError(e instanceof Error?e.message:'Could not update account.');}finally{setBusy(false);}
 }
 return <section><div className="table-card"><div className="table-heading"><h2>SAFAR accounts</h2><span>{rows.length} loaded · Auto updates every 5 seconds</span><button className="quiet" disabled={busy} onClick={()=>void refresh().catch(e=>setError(e.message))}>Refresh accounts</button></div>
 {error?<p className="error" role="alert">{error}</p>:null}{notice?<p className="phase-note" role="status">{notice}</p>:null}
 <div className="table-scroll"><table><thead><tr><th>Name</th><th>Contact</th><th>Role</th><th>Status</th><th>Manage account</th></tr></thead><tbody>{rows.map(row=><tr key={row.id}><td>{row.fullName||'Registration pending'}</td><td dir="ltr">{row.email||row.contactPhone||row.phone||'—'}{row.email&&(row.contactPhone||row.phone)?<small className="countdown">{row.contactPhone||row.phone}</small>:null}</td><td>{row.roles.join(', ')}</td><td><span className={row.status==='ACTIVE'?'status-active':'status-blocked'}>{row.status}</span></td><td>{row.roles.includes('ADMIN')?<small>Protected administrator</small>:<button className="quiet" disabled={busy} onClick={()=>{setEditing(row);setStatus(row.status==='BLOCKED'?'SUSPENDED':row.status);setReason('');setError('');setNotice('');}}>Change status</button>}</td></tr>)}</tbody></table></div>
 {!rows.length?<p className="empty">No accounts to show.</p>:null}{cursor?<button className="quiet more" disabled={busy} onClick={()=>{loaded.current+=100;void refresh().catch(e=>setError(e.message));}}>Load more</button>:null}</div>
 {editing?<form className="review-card" onSubmit={e=>{e.preventDefault();void save();}}><h3>Manage {editing.fullName||editing.email||editing.phone}</h3><p>Current status: {editing.status}</p><label>Account status<select value={status} disabled={busy} onChange={e=>setStatus(e.target.value)}><option value="ACTIVE">Active</option><option value="DEACTIVATED">Deactivated</option><option value="SUSPENDED">Suspended</option></select></label><label>Reason<textarea value={reason} disabled={busy} required minLength={3} maxLength={500} onChange={e=>setReason(e.target.value)}/></label><p className="fine-print">Deactivated or suspended accounts cannot use rides or wallet actions. Existing wallet balances, ride history and driver verification are retained. Reactivation restores access. Changes are recorded in the audit history.</p><div className="workspace-tabs"><button className="primary" disabled={busy||reason.trim().length<3||status===editing.status}>{busy?'Saving…':'Save account status'}</button><button className="quiet" type="button" disabled={busy} onClick={()=>setEditing(null)}>Close</button></div></form>:null}</section>;
}
