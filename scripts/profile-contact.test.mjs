import test from 'node:test';
import assert from 'node:assert/strict';
import {contactProfile,saveContactField} from '../src/lib/profile-contact.ts';
test('a missing profile row still has a persistent contact profile without admin privileges',()=>{
 assert.deepEqual(contactProfile({id:'u',user_metadata:{safar_profile_name:'Ali',safar_contact_phone:'+923001234567',is_admin:true}},null),{id:'u',full_name:'Ali',phone:'+923001234567',is_admin:false});
});
test('saved contact fields override stale rows; admin flags come only from the same database user',()=>{
 const user={id:'u',user_metadata:{safar_profile_name:'New name'}};
 assert.equal(contactProfile(user,{id:'u',full_name:'Old name',phone:null,is_admin:true}).full_name,'New name');
 assert.equal(contactProfile(user,{id:'other',full_name:'Other',phone:null,is_admin:true}).is_admin,false);
 assert.equal(contactProfile({id:'u'},{id:'other',full_name:'Other',phone:'+923001234567',is_admin:true}).full_name,'');
});
test('name and phone save separate fields and confirm the server returned the stored value',async()=>{
 let metadata={safar_contact_phone:'+923001234567'};
 const auth={updateUser:async({data})=>{metadata={...metadata,...data};return {data:{user:{id:'u',user_metadata:metadata}},error:null};}};
 assert.equal(await saveContactField(auth,'u','full_name',' Ali '),'Ali');
 assert.equal(metadata.safar_contact_phone,'+923001234567');
 await saveContactField(auth,'u','phone','+923111234567');assert.equal(metadata.safar_profile_name,'Ali');
});
test('failed or unconfirmed saves never report success',async()=>{
 await assert.rejects(saveContactField({updateUser:async()=>({data:{user:null},error:{message:'Network error'}})},'u','full_name','Ali'),/Network error/);
 await assert.rejects(saveContactField({updateUser:async()=>({data:{user:{id:'u',user_metadata:{}}},error:null})},'u','phone','+923001234567'),/confirm/);
});
