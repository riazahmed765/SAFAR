import {Platform} from 'react-native';
import * as SecureStore from 'expo-secure-store';
import {createSessionClient,resolveApiUrl} from '@safar/shared';
import {supabase} from './supabase';
export async function signOutEmailAccount(){
 const api=createSessionClient(resolveApiUrl(process.env.EXPO_PUBLIC_API_URL||'http://localhost:4000',Platform.OS==='web'&&typeof window!=='undefined'?window.location.hostname:undefined),Platform.OS==='web'?'WEB':'NATIVE',Platform.OS==='web'?undefined:{get:()=>SecureStore.getItemAsync('safar.refresh'),set:token=>SecureStore.setItemAsync('safar.refresh',token),clear:()=>SecureStore.deleteItemAsync('safar.refresh')});
 await Promise.allSettled([api.logout(),supabase?.auth.signOut()]);
}
