import React,{useEffect,useMemo,useRef,useState} from 'react';
import {ActivityIndicator,Platform,Pressable,ScrollView,StyleSheet,Text,View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import * as SecureStore from 'expo-secure-store';
import {createSessionClient,resolveApiUrl,type PublicUser} from '@safar/shared';
import {useAuth} from '../auth/AuthProvider';
import {supabase} from '../auth/supabase';
import {signOutEmailAccount} from '../auth/account-sign-out';
import type {DriverApplication} from '../auth/types';
import RideMarketplaceScreen from './RideMarketplaceScreen';
import AccountWorkspace from './AccountWorkspace';
import EmailProfileScreen from './EmailProfileScreen';
import PhoneAccountScreen from './PhoneAccountScreen';
import CashRidesPanel from './CashRidesPanel';
import SafarLogo from './SafarLogo';
import {accountIdentity} from '../lib/account-identity';

type Tab='map'|'dashboard'|'profile'|'wallet'|'notifications';
type Props={application:DriverApplication|null;applicationError:string;initialTab?:Tab;onOpenDriver:()=>void;onOpenAdmin:()=>void;onOpenSecurity:()=>void};

export default function UnifiedSafarScreen({application,applicationError,initialTab='map',onOpenDriver,onOpenAdmin,onOpenSecurity}:Props){
 const {session:emailSession,profile,refreshProfile}=useAuth();
 const [tab,setTab]=useState<Tab>(initialTab);
 const [account,setAccount]=useState<PublicUser|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState('');
 const [approvalSyncing,setApprovalSyncing]=useState(false);
 const syncedAccount=useRef<string|null>(null);
 const [memberState,setMemberState]=useState<{user:PublicUser|null;driver:{status:string;rejectionReason:string|null;serviceCity:string|null;serviceAreas:string[];vehicle:{category:string;make:string;model:string;color:string;plateNumber:string}|null}|null;statusReason:string|null}|null>(null);
 const [rideCategory,setRideCategory]=useState('');
 const [connectionError,setConnectionError]=useState('');
 const [hasExistingRide,setHasExistingRide]=useState(true);
 const [counts,setCounts]=useState({total:0,completed:0,cancelled:0});
 const api=useMemo(()=>createSessionClient(resolveApiUrl(process.env.EXPO_PUBLIC_API_URL||'http://localhost:4000',Platform.OS==='web'&&typeof window!=='undefined'?window.location.hostname:undefined),Platform.OS==='web'?'WEB':'NATIVE',Platform.OS==='web'?undefined:{get:()=>SecureStore.getItemAsync('safar.refresh'),set:token=>SecureStore.setItemAsync('safar.refresh',token),clear:()=>SecureStore.deleteItemAsync('safar.refresh')}),[]);
 const profileFullName=profile?.full_name||[emailSession?.user.user_metadata.safar_profile_name,emailSession?.user.user_metadata.full_name,emailSession?.user.user_metadata.name].find(value=>typeof value==='string'&&value.trim().length>=2&&value.trim().length<=100) as string|undefined;
 const profileContactPhone=profile?.phone&&/^\+923\d{9}$/.test(profile.phone)?profile.phone:undefined;
 useEffect(()=>{setTab(initialTab);},[initialTab]);
 useEffect(()=>{
  if(!emailSession)return;
  let live=true;setLoading(!account);
  const off=api.subscribe(user=>{if(live)setAccount(user?.email===emailSession.user.email?.toLowerCase()?user:null);});
  return()=>{live=false;off();};
 },[api,emailSession?.access_token]);
 useEffect(()=>{
  if(!emailSession)return;
  let live=true,running=false;
  const load=async()=>{
   if(running)return;running=true;
   try{
    const result=await api.memberStatus<NonNullable<typeof memberState>>(emailSession.access_token,{fullName:profileFullName,contactPhone:profileContactPhone});
    if(!live)return;setMemberState(result);setConnectionError('');
    if(result.user?.status==='ACTIVE'){
     if(!account)await api.exchangeMember(emailSession.access_token);
     else try{await api.syncUser();}catch(e){if((e as {status?:number}).status===401)await api.exchangeMember(emailSession.access_token);else throw e;}
    }
    if(live)setLoading(false);
   }catch(e){if(live){setConnectionError(e instanceof Error?e.message:'Could not check account status.');setLoading(false);}}
   finally{running=false;}
  };
  void load();const timer=setInterval(()=>void load(),5000);
  const focus=()=>void load();if(Platform.OS==='web')window.addEventListener('focus',focus);
  return()=>{live=false;clearInterval(timer);if(Platform.OS==='web')window.removeEventListener('focus',focus);};
 },[api,emailSession?.access_token,account?.id,profileFullName,profileContactPhone]);
 useEffect(()=>{
  if(!emailSession||!account?.roles.includes('DRIVER')||application?.status!=='approved'||syncedAccount.current===account.id)return;
  let live=true;setApprovalSyncing(true);
  void api.post<{status:string|null}>('/v1/account/sync-driver-approval',{accessToken:emailSession.access_token}).then(async result=>{
   if(result.status==='VERIFIED'){syncedAccount.current=account.id;await api.syncUser();}
  }).catch(e=>{if(live)setError(e.message);}).finally(()=>{if(live)setApprovalSyncing(false);});
  return()=>{live=false;};
 },[api,account?.id,account?.roles.includes('DRIVER'),emailSession?.access_token,application?.status]);
 useEffect(()=>{
  if(!emailSession||!supabase)return;
  let live=true;const uid=emailSession.user.id;
  const load=async()=>{
   const results=await Promise.all([undefined,'completed','cancelled','active'].map(async status=>{
    let query=supabase!.from('ride_requests').select('id',{count:'exact',head:true}).or(`passenger_id.eq.${uid},driver_id.eq.${uid}`);
    if(status==='active')query=query.in('status',['open','accepted']);else if(status)query=query.eq('status',status);
    const result=await query;if(result.error)throw result.error;return result.count||0;
   }));
   if(live){setCounts({total:results[0],completed:results[1],cancelled:results[2]});setHasExistingRide(results[3]>0);}
  };
  const reload=()=>void load().catch(e=>{if(live)setError(e.message);});reload();const timer=setInterval(reload,15000);return()=>{live=false;clearInterval(timer);};
 },[emailSession?.user.id,tab]);
 if(!emailSession)return null;
 const canonicalDriver=memberState?.driver;
 const currentApplication=application&&canonicalDriver?{...application,status:canonicalDriver.status==='VERIFIED'?'approved' as const:canonicalDriver.status==='REJECTED'?'rejected' as const:'pending' as const,admin_note:canonicalDriver.rejectionReason,service_city:canonicalDriver.serviceCity||application.service_city,service_areas:canonicalDriver.serviceAreas.length?canonicalDriver.serviceAreas:application.service_areas,...(canonicalDriver.vehicle?{vehicle_make:canonicalDriver.vehicle.make,vehicle_model:canonicalDriver.vehicle.model,vehicle_color:canonicalDriver.vehicle.color,plate_number:canonicalDriver.vehicle.plateNumber}:{})}:application;
 const identity=accountIdentity({profileName:profile?.full_name,accountName:account?.fullName,applicationName:application?.full_name,metadata:emailSession.user.user_metadata,roles:account?.roles,hasDriverApplication:!!application});
 const role=identity.role,isDriver=role==='driver';
 const opening=loading||approvalSyncing||!memberState;
 const profileView=<EmailProfileScreen embedded userId={emailSession.user.id} email={emailSession.user.email||''} profile={profile} application={currentApplication} onBack={()=>setTab('map')} onWallet={()=>setTab('wallet')} onEdit={onOpenDriver} onSaved={refreshProfile}/>;
 if((memberState?.user&&memberState.user.status!=='ACTIVE')||(connectionError&&!memberState))return <SafeAreaView style={s.safe}><View style={s.page}><SafarLogo size={64}/><Text style={s.title}>{connectionError?'Checking your SAFAR account':`Account ${memberState?.user?.status.toLowerCase()}`}</Text><Text>{connectionError||'Your account access has been paused by the administrator. Contact SAFAR support. This screen updates automatically when access is restored.'}</Text>{memberState?.statusReason?<Text style={s.card}>Admin note: {memberState.statusReason}</Text>:null}<Pressable style={s.button} onPress={()=>void api.logout().finally(signOutEmailAccount).catch(e=>setError(e.message))}><Text>Sign out</Text></Pressable></View></SafeAreaView>;
 return <SafeAreaView style={s.safe} edges={['top','bottom']}>
  <View style={s.header}><SafarLogo size={54}/><View style={s.identity}><Text style={s.brand}>SAFAR</Text><Pressable accessibilityRole="button" accessibilityLabel="Open my profile" onPress={()=>setTab('profile')}><Text style={s.accountName} numberOfLines={1}>{identity.name||'Add your name'}</Text></Pressable><Text style={s.roleText}>{identity.label}{rideCategory?` / ${rideCategory}`:identity.role==='driver'&&canonicalDriver?.vehicle?` / ${canonicalDriver.vehicle.category.replaceAll('_',' ')}`:''}</Text></View><Pressable accessibilityRole="button" style={s.button} onPress={()=>void api.logout().finally(signOutEmailAccount).catch(e=>setError(e.message))}><Text>Sign out</Text></Pressable></View>

  <View style={s.tabs}>{([['map','Map & rides'],['dashboard','Dashboard'],['profile','My profile'],...(isDriver?[['wallet','Wallet / receipts']]:[]),['notifications','Notifications']] as [Tab,string][]).map(([key,label])=><Pressable accessibilityRole="button" accessibilityState={{selected:tab===key}} key={key} style={[s.button,tab===key&&s.selected]} onPress={()=>setTab(key)}><Text>{label}</Text></Pressable>)}</View>
  {error?<Text accessibilityRole="alert" style={s.error}>{error}</Text>:null}
  <View style={s.content}>
   <View style={tab==='map'?{flex:1,minHeight:0,overflow:'hidden'}:{display:'none'}}>{opening?<ActivityIndicator color="#117554"/>:account&&!hasExistingRide?<ScrollView style={s.scroll} contentContainerStyle={s.page} showsVerticalScrollIndicator nestedScrollEnabled><CashRidesPanel key={role} session={api} isDriver={isDriver} userId={account.id} initialCategory={canonicalDriver?.vehicle?.category||'BIKE'} canPassengerBook={isDriver||!!account.fullName} onRequireProfile={()=>setTab('profile')} onCategoryChange={setRideCategory}/></ScrollView>:<RideMarketplaceScreen key={role} embedded onRequireAccount={!account?.fullName?()=>setTab('profile'):undefined} userId={emailSession.user.id} email={emailSession.user.email||''} fullName={identity.name} initialRole={role} driverApplication={currentApplication} driverStatus={currentApplication?.status||null} driverStatusError={applicationError} canDrive={currentApplication?.status==='approved'} isAdmin={!!profile?.is_admin} onOpenDriver={onOpenDriver} onOpenAdmin={onOpenAdmin} onOpenSecurity={onOpenSecurity} onOpenProfile={()=>setTab('profile')} onOpenDashboard={()=>setTab('dashboard')} onSignOut={()=>void signOutEmailAccount()}/>}</View>
   {tab==='profile'?profileView:null}
   {tab!=='map'&&tab!=='profile'?(opening?<ActivityIndicator color="#117554"/>:account?<ScrollView style={s.scroll} contentContainerStyle={s.page} showsVerticalScrollIndicator nestedScrollEnabled><AccountWorkspace session={api} isDriver={isDriver} userId={account.id} locale={account.locale} initialTab={tab==='wallet'&&!isDriver?'dashboard':tab} hideTabs/></ScrollView>:tab==='dashboard'?<ScrollView style={s.scroll} contentContainerStyle={s.page} showsVerticalScrollIndicator nestedScrollEnabled>
    <Text style={s.title}>{isDriver?'Driver dashboard':'Passenger dashboard'}</Text>
    <View style={s.card}><Text style={s.title}>{identity.name||'Complete your profile'}</Text><Text>Total rides: {counts.total}</Text><Text>Completed rides: {counts.completed}</Text><Text>Cancelled rides: {counts.cancelled}</Text>{isDriver?<Text>Driver verification: {application?.status||'Not submitted'}</Text>:null}</View>
    <Pressable style={s.button} onPress={()=>setTab('map')}><Text>Open map & rides</Text></Pressable><Pressable style={s.button} onPress={()=>setTab('profile')}><Text>Update my profile / view travel history</Text></Pressable>
    <View style={s.card}><Text>Connect your verified mobile number once to activate wallet balance, receipt uploads and account alerts.</Text><Pressable style={s.button} onPress={()=>setTab('wallet')}><Text>Connect wallet & alerts</Text></Pressable></View>
    {isDriver?<Pressable style={s.button} onPress={onOpenDriver}><Text>Driver verification / vehicle details</Text></Pressable>:null}
    <Pressable style={s.button} onPress={onOpenSecurity}><Text>Account password</Text></Pressable>{profile?.is_admin?<Pressable style={s.button} onPress={onOpenAdmin}><Text>Admin Panel</Text></Pressable>:null}
   </ScrollView>:<PhoneAccountScreen embedded sessionClient={api} emailAccessToken={emailSession.access_token} email={emailSession.user.email} initialRole={isDriver?'DRIVER':'PASSENGER'} initialTab={tab} onEmailSignOut={signOutEmailAccount}/>):null}
  </View>
 </SafeAreaView>;
}
const s=StyleSheet.create({safe:{flex:1,minHeight:0,overflow:'hidden',backgroundColor:'#f4f5ef'},header:{padding:16,flexDirection:'row',alignItems:'center',gap:12},identity:{flex:1},accountName:{fontSize:19,fontWeight:'800',color:'#183a2c',marginTop:4},brand:{fontSize:23,fontWeight:'900',letterSpacing:3,color:'#183a2c'},roles:{flexDirection:'row',marginHorizontal:16,padding:4,backgroundColor:'#e5ece2',borderRadius:14},role:{flex:1,padding:12,borderRadius:10,alignItems:'center'},roleText:{fontWeight:'800',color:'#183a2c'},tabs:{flexDirection:'row',flexWrap:'wrap',gap:8,padding:16},button:{padding:12,borderWidth:1,borderColor:'#b7cebb',borderRadius:10,backgroundColor:'#fff'},selected:{backgroundColor:'#cee6cf',borderColor:'#117554'},content:{flex:1,minHeight:0,overflow:'hidden'},scroll:{flex:1,minHeight:0},page:{padding:20,gap:16,maxWidth:1100,width:'100%',alignSelf:'center'},title:{fontSize:23,fontWeight:'800',color:'#183a2c'},card:{padding:20,gap:12,borderRadius:16,backgroundColor:'#fff',borderWidth:1,borderColor:'#dce5d7'},error:{color:'#a4432d',paddingHorizontal:16}});
