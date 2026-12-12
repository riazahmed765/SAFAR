import test from 'node:test';
import assert from 'node:assert/strict';
import {accountIdentity} from '../src/lib/account-identity.ts';

test('a passenger displays only the registered passenger role and saved name',()=>{
 assert.deepEqual(accountIdentity({profileName:' Ali ',metadata:{safar_role:'passenger'},roles:['PASSENGER'],hasDriverApplication:false}),{role:'passenger',label:'Passenger',name:'Ali'});
 assert.equal(accountIdentity({hasDriverApplication:false}).role,'passenger');
});
test('driver accounts and existing driver applications retain their role after login',()=>{
 assert.equal(accountIdentity({roles:['DRIVER'],hasDriverApplication:false}).role,'driver');
 assert.equal(accountIdentity({hasDriverApplication:true,applicationName:'Driver Ali'}).name,'Driver Ali');
 assert.equal(accountIdentity({hasDriverApplication:true}).role,'driver');
 assert.equal(accountIdentity({metadata:{safar_role:'driver',full_name:'Usman'},hasDriverApplication:false}).role,'driver');
});
test('names use account records before signup metadata and never invent a name',()=>{
 assert.equal(accountIdentity({accountName:'Current name',metadata:{full_name:'Old name'},hasDriverApplication:false}).name,'Current name');
 assert.equal(accountIdentity({metadata:{full_name:'Registered name'},hasDriverApplication:false}).name,'Registered name');
 assert.equal(accountIdentity({metadata:{full_name:123},hasDriverApplication:false}).name,'');
});
