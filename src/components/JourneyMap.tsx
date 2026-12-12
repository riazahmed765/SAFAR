import React,{useEffect,useState} from 'react';
import {Text,View} from 'react-native';
import SafarMap,{type MapPoint} from './SafarMap';
import {loadRideAlternatives} from '../auth/ride-service';
type Coordinate=[number,number];
export default function JourneyMap({pickup,drop,driver,onMapPress}:{pickup?:Coordinate|null;drop?:Coordinate|null;driver?:Coordinate|null;onMapPress?:(p:Coordinate)=>void}){
 const [route,setRoute]=useState<Coordinate[]|null>(null),[summary,setSummary]=useState(''),[error,setError]=useState('');
 const a=pickup?.[0],b=pickup?.[1],c=drop?.[0],d=drop?.[1];
 useEffect(()=>{
  let live=true;setRoute(null);setSummary('');setError('');
  if(a===undefined||b===undefined||c===undefined||d===undefined)return;
  setSummary('Finding driving route…');
  void loadRideAlternatives({pickup_longitude:a,pickup_latitude:b,destination_longitude:c,destination_latitude:d}).then(routes=>{
   if(!live)return;const best=routes[0];setRoute(best.geometry.coordinates as Coordinate[]);setSummary(`${(best.distance/1000).toFixed(1)} km · ${Math.max(1,Math.round(best.duration/60))} min`);
  }).catch(()=>{if(live){setSummary('');setError('Driving route is temporarily unavailable. Pickup and destination pins are still shown.');}});
  return()=>{live=false;};
 },[a,b,c,d]);
 const points:MapPoint[]=[...(pickup?[{longitude:pickup[0],latitude:pickup[1],kind:'pickup' as const}]:[]),...(drop?[{longitude:drop[0],latitude:drop[1],kind:'destination' as const}]:[]),...(driver?[{longitude:driver[0],latitude:driver[1],kind:'driver' as const}]:[])];
 return <View style={{gap:8}}><SafarMap center={driver||pickup||undefined} points={points} routeCoordinates={route} onMapPress={onMapPress}/><Text>● Pickup   ● Destination   ● Driver</Text>{summary?<Text>{summary}</Text>:null}{error?<Text accessibilityRole="alert" style={{color:'#a4432d'}}>{error}</Text>:null}</View>;
}
