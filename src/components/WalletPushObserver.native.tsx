import {useEffect} from 'react';
import {useRouter} from 'expo-router';
import * as Notifications from 'expo-notifications';
export default function WalletPushObserver(){
 const router=useRouter();
 useEffect(()=>{
  const open=(response:Notifications.NotificationResponse)=>{if(response.notification.request.content.data?.url==='/phone-login')router.push('/phone-login');};
  const response=Notifications.getLastNotificationResponse();if(response){open(response);void Notifications.clearLastNotificationResponseAsync();}
  const listener=Notifications.addNotificationResponseReceivedListener(open);return()=>listener.remove();
 },[router]);return null;
}
