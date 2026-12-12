'use client';
import {useRef,useState} from 'react';
import {pkrToPaise,type SessionClient} from '@safar/shared';
export default function BankDepositForm({session,userId,done}:{session:SessionClient;userId:string;done:()=>Promise<void>}){
 const [amount,setAmount]=useState(''),[reference,setReference]=useState(''),[reason,setReason]=useState('Bank deposit verified against bank statement'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const operation=useRef<{hash:string;key:string}|null>(null);
 return <form className="review-card" onSubmit={e=>{e.preventDefault();setBusy(true);setError('');setNotice('');void (async()=>{try{
  const body={amountPaise:pkrToPaise(amount),reference,reason},hash=JSON.stringify({userId,...body});
  if(operation.current?.hash!==hash)operation.current={hash,key:crypto.randomUUID()};
  await session.post(`/v1/admin/finance/drivers/${userId}/bank-deposits`,{...body,idempotencyKey:operation.current.key});
  operation.current=null;setAmount('');setReference('');setNotice('Verified deposit added. The driver has been notified.');await done();
 }catch(err){setError(err instanceof Error?err.message:'Could not credit deposit.');}finally{setBusy(false);}})();}}>
 <h4>Add verified bank deposit</h4><p className="fine-print">Confirm the money reached your bank account, then credit this driver. For an uploaded screenshot, approve its pending top-up request instead so the same transfer is credited once.</p><div className="finance-forms"><label>Deposit amount (PKR)<input inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)} required disabled={busy}/></label><label>Unique bank transaction reference<input value={reference} onChange={e=>setReference(e.target.value)} minLength={3} maxLength={100} required disabled={busy}/></label></div><label>Verification note<textarea value={reason} onChange={e=>setReason(e.target.value)} minLength={3} maxLength={500} required disabled={busy}/></label><button className="primary" disabled={busy}>{busy?'Adding deposit…':'Confirm deposit & add to wallet'}</button>{error?<p className="error" role="alert">{error}</p>:null}{notice?<p className="phase-note" role="status">{notice}</p>:null}</form>;
}
