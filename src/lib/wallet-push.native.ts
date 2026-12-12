import {Platform} from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import type {SessionClient} from '@safar/shared';
Notifications.setNotificationHandler({handleNotification:async()=>({shouldShowBanner:true,shouldShowList:true,shouldPlaySound:true,shouldSetBadge:false})});
export async function enableWalletPush(session:SessionClient):Promise<void>{
 const projectId=Constants.expoConfig?.extra?.eas?.projectId??Constants.easConfig?.projectId;
 if(!projectId)throw new Error('Phone push needs the SAFAR Expo project and a new Android/iOS app build. Contact the operator to finish push setup.');
 if(Platform.OS==='android')await Notifications.setNotificationChannelAsync('wallet',{name:'Wallet & recharge',importance:Notifications.AndroidImportance.HIGH});
 let permission=await Notifications.getPermissionsAsync();
 if(permission.status!=='granted')permission=await Notifications.requestPermissionsAsync();
 if(permission.status!=='granted')throw new Error('Allow notifications in phone settings to receive wallet alerts.');
 const {data:token}=await Notifications.getExpoPushTokenAsync({projectId});
 await session.post('/v1/push-device',{token});
}
