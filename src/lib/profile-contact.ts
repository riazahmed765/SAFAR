import type {SafarProfile} from '../auth/types';
type ContactUser={id:string;user_metadata?:Record<string,unknown>};
type ContactAuth={updateUser:(attributes:{data:Record<string,string>})=>PromiseLike<{data:{user:ContactUser|null};error:{message:string}|null}>};
const clean=(value:unknown)=>typeof value==='string'&&value.trim()?value.trim():null;

export function contactProfile(user:ContactUser,row:SafarProfile|null):SafarProfile{
 const metadata=user.user_metadata||{};
 const ownRow=row?.id===user.id?row:null;
 // Contact metadata is editable by its owner. Never take roles/admin flags from it.
 return {id:user.id,full_name:clean(metadata.safar_profile_name)||ownRow?.full_name||clean(metadata.full_name)||clean(metadata.name)||'',phone:clean(metadata.safar_contact_phone)||ownRow?.phone||null,is_admin:ownRow?.is_admin===true};
}

export async function saveContactField(auth:ContactAuth,userId:string,field:'phone'|'full_name',input:string){
 const value=input.trim();
 if(field==='phone'?!/^\+923\d{9}$/.test(value):value.length<2||value.length>100)throw new Error(field==='phone'?'Enter a valid Pakistani mobile number.':'Enter a name between 2 and 100 characters.');
 const key=field==='phone'?'safar_contact_phone':'safar_profile_name';
 const {data,error}=await auth.updateUser({data:{[key]:value,...(field==='full_name'?{full_name:value}:{})}});
 if(error)throw new Error(error.message);
 if(!data.user||data.user.id!==userId||data.user.user_metadata?.[key]!==value)throw new Error('Could not confirm the saved profile. Please try again.');
 return value;
}
