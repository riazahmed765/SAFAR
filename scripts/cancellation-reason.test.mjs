import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
test('cancellation records a required reason, owner and timestamp atomically',async()=>{
 const db=await PGlite.create();
 const p='00000000-0000-4000-8000-000000000001',d='00000000-0000-4000-8000-000000000002',other='00000000-0000-4000-8000-000000000003',id='00000000-0000-4000-8000-000000000004';
 try{
  await db.exec(`create schema auth;create role authenticated;create table auth.users(id uuid primary key);
   create function auth.uid() returns uuid language sql as 'select nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
   create table ride_requests(id uuid primary key,passenger_id uuid,driver_id uuid,status text);`);
  for(const user of [p,d,other])await db.query('insert into auth.users values($1)',[user]);
  await db.exec(await readFile(new URL('../supabase/migrations/20261128010000_safar_cancellation_reason.sql',import.meta.url),'utf8'));
  const actor=value=>db.query("select set_config('request.jwt.claim.sub',$1,false)",[value]);
  const setup=async status=>{await db.query('delete from ride_requests');await db.query('insert into ride_requests(id,passenger_id,driver_id,status) values($1,$2,$3,$4)',[id,p,status==='open'?null:d,status]);};
  const cancel=reason=>db.query('select cancel_safar_ride_with_reason($1,$2) result',[id,reason]);
  const row=async()=> (await db.query('select * from ride_requests')).rows[0];
  await setup('accepted');await actor(p);
  for(const reason of ['',null,'  ','x'.repeat(501)])await assert.rejects(cancel(reason),/cancellation reason/);
  assert.equal((await row()).status,'accepted');
  await actor(other);await assert.rejects(cancel('Not travelling'),/does not belong/);
  await actor(p);const response=await cancel('  No longer travelling  ');
  assert.equal(response.rows[0].result.status,'cancelled');
  let saved=await row();assert.equal(saved.cancellation_reason,'No longer travelling');assert.equal(saved.cancelled_by,p);assert.ok(saved.cancelled_at);
  const time=String(saved.cancelled_at);await cancel('Changed retry');saved=await row();assert.equal(saved.cancellation_reason,'No longer travelling');assert.equal(String(saved.cancelled_at),time);
  await actor(other);await assert.rejects(cancel('Unrelated request'),/does not belong/);
  await setup('completed');await actor(p);await assert.rejects(cancel('Not travelling'),/completed ride/);assert.equal((await row()).status,'completed');
  await setup('accepted');await actor(d);await cancel('Passenger did not arrive');assert.equal((await row()).cancelled_by,d);
  await setup('open');await actor(p);await cancel('Plans changed');assert.equal((await row()).status,'cancelled');
  await actor('');await assert.rejects(cancel('Plans changed'),/Sign in/);
  await actor(p);await assert.rejects(db.query('select cancel_safar_ride($1)',[id]),/cancellation reason/);
 }finally{await db.close();}
});
