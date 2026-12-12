import React,{useState} from 'react';
import {Pressable,StyleSheet,Text,TextInput,View} from 'react-native';
export default function CancelRideForm({onCancel,disabled=false}:{onCancel:(reason:string)=>Promise<void>;disabled?:boolean}){
 const [open,setOpen]=useState(false),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 if(!open)return <Pressable accessibilityRole="button" disabled={disabled} style={s.button} onPress={()=>setOpen(true)}><Text style={s.label}>Cancel ride</Text></Pressable>;
 return <View style={s.panel}><Text style={s.heading}>Why are you cancelling?</Text>
  <View style={s.choices}>{['No longer travelling','Plans changed','Booked by mistake'].map(value=><Pressable key={value} accessibilityRole="button" disabled={busy} style={[s.choice,reason===value&&s.selected]} onPress={()=>{setReason(value);setError('');}}><Text>{value}</Text></Pressable>)}</View>
  <TextInput accessibilityLabel="Cancellation reason" placeholder="Enter your reason" value={reason} onChangeText={value=>{setReason(value);setError('');}} editable={!busy} multiline maxLength={500} style={s.input}/>
  <Pressable accessibilityRole="button" disabled={busy||disabled||reason.trim().length<3} style={[s.button,(busy||reason.trim().length<3)&&{opacity:0.5}]} onPress={()=>{setBusy(true);setError('');void onCancel(reason.trim()).then(()=>{setOpen(false);setReason('');}).catch(e=>setError(e instanceof Error?e.message:'Could not cancel this ride. Please try again.')).finally(()=>setBusy(false));}}><Text style={s.label}>{busy?'Cancelling…':'Confirm cancellation'}</Text></Pressable>
  <Pressable accessibilityRole="button" disabled={busy} style={s.choice} onPress={()=>{setOpen(false);setError('');}}><Text>Keep my ride</Text></Pressable>
  {error?<Text accessibilityRole="alert" style={s.error}>{error}</Text>:null}
 </View>;
}
const s=StyleSheet.create({panel:{gap:12,padding:14,borderWidth:1,borderColor:'#e1cbbd',borderRadius:12},heading:{fontWeight:'800',color:'#183a2c'},choices:{flexDirection:'row',flexWrap:'wrap',gap:8},choice:{padding:10,borderRadius:9,borderWidth:1,borderColor:'#cad7c7'},selected:{backgroundColor:'#dcebd6'},input:{padding:12,minHeight:70,borderWidth:1,borderColor:'#cbd7c6',borderRadius:10,color:'#183a2c'},button:{padding:14,borderWidth:1,borderColor:'#bc6b54',borderRadius:10,backgroundColor:'#fff3ee'},label:{color:'#8b3623',fontWeight:'800'},error:{color:'#a4432d',lineHeight:20}});
