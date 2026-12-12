import React,{useEffect,useState} from 'react';
import {Image,Pressable,ScrollView,StyleSheet,Text,TextInput,View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {normalizePakistanPhone} from '@safar/shared';
import {supabase} from '../auth/supabase';
import SafarLogo from './SafarLogo';
import CancelRideForm from './CancelRideForm';
import {signOutEmailAccount} from '../auth/account-sign-out';
import {cancelRideRequest} from '../auth/ride-service';
import type {DriverApplication,SafarProfile} from '../auth/types';
import {saveContactField} from '../lib/profile-contact';

type Trip={cancellation_reason?:string|null;service_category?:string|null;id:string;passenger_id:string;driver_id:string|null;pickup_label:string;destination_label:string;status:string;fare_offer:number;created_at:string};
type Props={embedded?:boolean;userId:string;email:string;profile:SafarProfile|null;application:DriverApplication|null;onBack:()=>void;onWallet:()=>void;onEdit:()=>void;onSaved:()=>void};
const messageOf=(e:unknown)=>typeof (e as {message?:unknown})?.message==='string'?(e as {message:string}).message:'Please try again.';
export default function EmailProfileScreen({userId,email,profile,application,onBack,onWallet,onEdit,onSaved,embedded=false}:Props){
 const [photo,setPhoto]=useState(''),[trips,setTrips]=useState<Trip[]>([]),[offset,setOffset]=useState(0),[more,setMore]=useState(false),[error,setError]=useState('');
 const [name,setName]=useState(profile?.full_name||application?.full_name||''),[phone,setPhone]=useState(profile?.phone||application?.phone||'');
 const [savedName,setSavedName]=useState(name),[savedPhone,setSavedPhone]=useState(phone),[busy,setBusy]=useState('');
 const [nameMessage,setNameMessage]=useState(''),[phoneMessage,setPhoneMessage]=useState(''),[nameError,setNameError]=useState(''),[phoneError,setPhoneError]=useState(''),[rideMessage,setRideMessage]=useState('');
 async function load(start=0){
  try{
   if(!supabase)throw new Error('SAFAR is not connected.');
   const fields='id,passenger_id,driver_id,pickup_label,destination_label,status,fare_offer,service_category,created_at';
   const query=(columns:string)=>supabase!.from('ride_requests').select(columns).or(`passenger_id.eq.${userId},driver_id.eq.${userId}`).order('created_at',{ascending:false}).range(start,start+19);
   let result=await query(fields+',service_category,cancellation_reason');
   if(result.error?.code==='42703'||result.error?.code==='PGRST204')result=await query(fields+',cancellation_reason');
   if(result.error?.code==='42703'||result.error?.code==='PGRST204')result=await query(fields);
   const {error}=result;const data=result.data as unknown as Trip[]|null;
   if(error)throw error;
   if(!data)throw new Error('Could not load your rides.');
   setTrips(old=>start?[...old,...data]:data);setOffset(start+data.length);setMore(data.length===20);
  }catch(e){setError(messageOf(e));}
 }
 useEffect(()=>{void load();if(application?.driver_photo_path)void supabase?.storage.from('safar-driver-verification').createSignedUrl(application.driver_photo_path,300).then(({data})=>setPhoto(data?.signedUrl||''));},[userId,application?.driver_photo_path]);
 async function saveField(field:'phone'|'full_name'){
  const isPhone=field==='phone',setMessage=isPhone?setPhoneMessage:setNameMessage,setFieldError=isPhone?setPhoneError:setNameError;
  setMessage('');setFieldError('');
  const value=isPhone?normalizePakistanPhone(phone):name.trim();
  if(!value||(!isPhone&&(value.length<2||value.length>100))){setFieldError(isPhone?'Enter a valid Pakistani mobile number, e.g. 03012345678.':'Enter a name between 2 and 100 characters.');return;}
  setBusy(field);
  try{
   if(!supabase)throw new Error('SAFAR is not connected.');
   const saved=await saveContactField(supabase.auth,userId,field,value);
   if(isPhone){setPhone(saved);setSavedPhone(saved);}else{setName(saved);setSavedName(saved);}
   setMessage(isPhone?'Phone number saved.':'Profile name saved.');onSaved();
  }catch(e){setFieldError(messageOf(e));}finally{setBusy('');}
 }
 async function cancel(trip:Trip,reason:string){
  setError('');setRideMessage('');
  await cancelRideRequest(trip.id,reason);await load();setRideMessage(`Ride cancelled: ${reason}`);
 }

 return <SafeAreaView style={s.safe}><ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
  {!embedded?<><Pressable onPress={onBack}><Text>← Back to SAFAR</Text></Pressable>
  <View style={s.header}><SafarLogo size={60}/><View><Text style={s.title}>SAFAR</Text><Text>{application?'Driver dashboard':'Passenger dashboard'}</Text></View></View>
  <Text style={s.title}>My profile</Text><Pressable style={s.button} onPress={()=>void signOutEmailAccount().catch(e=>setError(messageOf(e)))}><Text>Sign out</Text></Pressable>
  </>:<Text style={s.title}>My profile</Text>}
  <View style={s.card}>
   {photo?<Image source={{uri:photo}} style={s.photo}/>:null}<Text style={s.title}>{savedName||email}</Text><Text>{email}</Text><Text>{savedPhone||'Phone not added'}</Text>
   <Text>Mobile number</Text><TextInput accessibilityLabel="Profile phone number" value={phone} onChangeText={value=>{setPhone(value);setPhoneMessage('');setPhoneError('');}} keyboardType="phone-pad" autoComplete="tel" placeholder="03012345678" maxLength={30} style={s.input}/>
   <Pressable accessibilityRole="button" disabled={!!busy} style={s.button} onPress={()=>void saveField('phone')}><Text>{busy==='phone'?'Saving phone number…':'Save phone number'}</Text></Pressable>
   {phoneMessage?<Text accessibilityLiveRegion="polite" style={s.success}>{phoneMessage}</Text>:null}{phoneError?<Text accessibilityRole="alert" style={s.error}>{phoneError}</Text>:null}
   <Text>Profile name</Text><TextInput accessibilityLabel="Profile name" value={name} onChangeText={value=>{setName(value);setNameMessage('');setNameError('');}} maxLength={100} placeholder="Your full name" style={s.input}/>
   <Pressable accessibilityRole="button" disabled={!!busy} style={s.button} onPress={()=>void saveField('full_name')}><Text>{busy==='full_name'?'Saving profile name…':'Save profile name'}</Text></Pressable>
   {nameMessage?<Text accessibilityLiveRegion="polite" style={s.success}>{nameMessage}</Text>:null}{nameError?<Text accessibilityRole="alert" style={s.error}>{nameError}</Text>:null}
   {application?<><Text>Driver verification: {application.status}</Text><Text>{application.vehicle_make} {application.vehicle_model} · {application.vehicle_color}</Text><Text>Vehicle number: {application.plate_number}</Text><Text>{application.service_city} · {application.service_areas?.join(', ')}</Text><Pressable style={s.button} onPress={onEdit}><Text>Edit driver profile / application</Text></Pressable><Text>Driver verification details are updated through the application above.</Text></>:null}
  </View>
  <Pressable style={s.button} onPress={onWallet}><Text style={{fontWeight:'800'}}>Open wallet, dashboard & notifications →</Text></Pressable><Text>Your wallet and account alerts are available from the tabs above.</Text>
  <Text style={s.title}>My travel history</Text>{rideMessage?<Text accessibilityLiveRegion="polite" style={s.success}>{rideMessage}</Text>:null}
  {trips.map(t=><View key={t.id} style={s.card}><Text>{t.pickup_label} → {t.destination_label}</Text><Text>{t.status}{t.service_category?` · ${t.service_category.replaceAll('_',' ').toUpperCase()}`:''} · PKR {t.fare_offer}</Text>{t.cancellation_reason?<Text>Cancellation reason: {t.cancellation_reason}</Text>:null}
   {((t.status==='open'&&t.passenger_id===userId)||(t.status==='accepted'&&(t.passenger_id===userId||t.driver_id===userId)))?<CancelRideForm disabled={!!busy} onCancel={reason=>cancel(t,reason)}/>:null}
   <Text>{new Date(t.created_at).toLocaleString('en-PK',{timeZone:'Asia/Karachi'})}</Text></View>)}
  {!trips.length?<Text>No previous rides.</Text>:null}{more?<Pressable style={s.button} onPress={()=>void load(offset)}><Text>Older rides</Text></Pressable>:null}{error?<Text accessibilityRole="alert" style={s.error}>{error}</Text>:null}
 </ScrollView></SafeAreaView>;
}
const s=StyleSheet.create({safe:{flex:1,backgroundColor:'#f4f5ef'},page:{padding:24,gap:16,maxWidth:650,width:'100%',alignSelf:'center'},header:{flexDirection:'row',alignItems:'center',gap:12},title:{fontSize:23,fontWeight:'800',color:'#183a2c'},card:{padding:18,backgroundColor:'white',borderRadius:16,gap:10,borderWidth:1,borderColor:'#dce5d7'},button:{padding:15,borderWidth:1,borderColor:'#b7cebb',borderRadius:10,backgroundColor:'#edf4e8'},input:{padding:12,borderWidth:1,borderColor:'#dce5d7',borderRadius:9},photo:{width:100,height:100,borderRadius:50},success:{color:'#117554'},error:{color:'#a4432d'}});
