'use client';
import {useEffect,useState} from 'react';
import type {SessionClient} from '@safar/shared';
type Rating={id:string;score:number;comment:string|null;createdAt:string;rideId:string;recipient:{fullName:string|null;phone:string|null};author:{fullName:string|null}};
export default function RatingsWorkspace({session}:{session:SessionClient}){
 const [rows,setRows]=useState<Rating[]>([]),[cursor,setCursor]=useState<string|null>(null),[error,setError]=useState('');
 async function load(next?:string){try{const r=await session.get<{items:Rating[];nextCursor:string|null}>(`/v1/admin/ratings?limit=25${next?`&cursor=${next}`:''}`);setRows(old=>next?[...old,...r.items]:r.items);setCursor(r.nextCursor);setError('');}catch(e){setError(e instanceof Error?e.message:'Could not load ratings.');}}
 useEffect(()=>{void load();},[session]);
 return <section><h2>Passenger ratings</h2><button className="quiet" onClick={()=>void load()}>Refresh ratings</button>{error?<p role="alert" className="error">{error}</p>:null}{rows.map(r=><article className="review-card" key={r.id}><h3>{r.recipient.fullName||r.recipient.phone} · {r.score}/5</h3><p>{r.comment||'No comment'}</p><p className="fine-print">Passenger: {r.author.fullName||'Passenger'} · {new Date(r.createdAt).toLocaleString('en-PK',{timeZone:'Asia/Karachi'})}<br/>Ride: {r.rideId}</p></article>)}{!rows.length?<p>No ratings yet.</p>:null}{cursor?<button className="quiet" onClick={()=>void load(cursor)}>Older ratings</button>:null}</section>;
}
