import React,{useState} from 'react';
import {Pressable,StyleSheet,Text,View} from 'react-native';
import {type Locale} from '@safar/shared';
import {openAdminPanel} from '../auth/admin-panel';

export default function AdminPanelLink({locale='en'}:{locale?:Locale}){
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function open(){setBusy(true);setError('');try{await openAdminPanel();}catch(e){setError(e instanceof Error?e.message:'Could not open the admin panel.');}finally{setBusy(false);}}
 return <View style={styles.section}><Pressable accessibilityRole="link" accessibilityLabel={locale==='ur'?'ایڈمن پینل':'Admin Panel'} disabled={busy} style={styles.button} onPress={()=>void open()}><View style={styles.copy}><Text style={styles.title}>{busy?'Opening…':locale==='ur'?'ایڈمن پینل':'Admin Panel'}</Text></View><Text style={styles.arrow}>→</Text></Pressable>{error?<Text accessibilityRole="alert" style={styles.error}>{error}</Text>:null}</View>;
}
const styles=StyleSheet.create({section:{marginBottom:20},button:{minHeight:60,paddingHorizontal:15,paddingVertical:12,flexDirection:'row',alignItems:'center',gap:12,borderWidth:1,borderColor:'#c7d8c5',borderRadius:12,backgroundColor:'#f3f7ee'},copy:{flex:1},title:{fontSize:14,fontWeight:'800',color:'#195b40'},subtitle:{fontSize:11,color:'#71836a',marginTop:4},arrow:{fontSize:20,color:'#117554',fontWeight:'700'},error:{color:'#a4432d',fontSize:12,marginTop:8}});
