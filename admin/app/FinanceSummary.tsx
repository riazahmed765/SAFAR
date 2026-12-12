'use client';
import {useCallback,useEffect,useState} from 'react';
import {displayPkr,type SessionClient} from '@safar/shared';
type Summary={totalDrivers:number;driverStatuses:Record<string,number>;completedRides:number;cancelledRides:number;incomePaise:string;commissionPaise:string;pendingBankProofs:number};
export default function FinanceSummary({session}:{session:SessionClient}){
 const [data,setData]=useState<Summary|null>(null),[error,setError]=useState('');
 const load=useCallback(async()=>{setData(await session.get<Summary>('/v1/admin/finance/summary'));setError('');},[session]);
 useEffect(()=>{void load().catch(e=>setError(e.message));const timer=setInterval(()=>void load().catch(e=>setError(e.message)),15000);return()=>clearInterval(timer);},[load]);
 return <div>{error?<p className="error" role="alert">Dashboard refresh: {error}</p>:null}{data?<><div className="finance-stats">{[['Drivers',data.totalDrivers],['Ride income',displayPkr(data.incomePaise)],['Commission collected',displayPkr(data.commissionPaise)],['Completed rides',data.completedRides],['Cancelled rides',data.cancelledRides],['Bank proofs awaiting review',data.pendingBankProofs]].map(([label,value])=><div key={label}><small>{label}</small><strong>{value}</strong></div>)}</div><p className="fine-print">{['VERIFIED','PENDING','REJECTED','SUSPENDED'].map(status=>`${status}: ${data.driverStatuses[status]||0}`).join(' · ')}</p></>:<p className="fine-print">Loading driver totals…</p>}</div>;
}
