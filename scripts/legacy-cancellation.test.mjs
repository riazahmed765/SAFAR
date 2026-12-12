import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

test('legacy cancellation enforces ownership, states and idempotency', async () => {
  const db = await PGlite.create();
  try {
    await db.exec(`
      create schema auth;
      create role authenticated;
      create function auth.uid() returns uuid language sql as
        'select nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
      create table public.ride_requests(id uuid primary key, passenger_id uuid not null, driver_id uuid, status text);
    `);
    await db.exec(await readFile(new URL('../supabase/migrations/20261128000000_safar_participant_cancellation.sql',import.meta.url),'utf8'));
    const passenger='00000000-0000-4000-8000-000000000001',driver='00000000-0000-4000-8000-000000000002',stranger='00000000-0000-4000-8000-000000000003';
    const id='00000000-0000-4000-8000-000000000004';
    const actor=async value=>db.query("select set_config('request.jwt.claim.sub',$1,false)",[value]);
    const setup=async status=>{await db.query('delete from ride_requests');await db.query('insert into ride_requests values($1,$2,$3,$4)',[id,passenger,status==='open'?null:driver,status]);};
    const cancel=()=>db.query('select cancel_safar_ride($1)',[id]);
    const state=async()=> (await db.query('select status from ride_requests')).rows[0].status;
    await setup('open');await actor(passenger);await cancel();assert.equal(await state(),'cancelled');
    await cancel();assert.equal(await state(),'cancelled','repeat is idempotent');
    for(const participant of [passenger,driver]){await setup('accepted');await actor(participant);await cancel();assert.equal(await state(),'cancelled');}
    await setup('accepted');await actor(stranger);await assert.rejects(cancel(),/does not belong/);assert.equal(await state(),'accepted');
    await actor('');await assert.rejects(cancel(),/Sign in/);assert.equal(await state(),'accepted');
    await setup('completed');await actor(passenger);await assert.rejects(cancel(),/completed ride/);assert.equal(await state(),'completed');
    await setup('open');await actor(driver);await assert.rejects(cancel(),/does not belong/);assert.equal(await state(),'open');
    await db.query('delete from ride_requests');await actor(passenger);await assert.rejects(cancel(),/unavailable/);
  } finally {await db.close();}
});
