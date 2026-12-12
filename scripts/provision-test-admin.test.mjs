import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { provisionAdmin, startSetup, validateSecret } from './provision-test-admin.mjs';

const secret = `sb_secret_${'x'.repeat(30)}`;
function fixture({ collision = false, rejectRole = false, rejectLogin = false, rejectCleanup = false } = {}) {
  const calls = { created: [], removed: [], signedOut: 0 };
  const admin = {
    auth: { admin: {
      listUsers: async () => ({ data: { users: [] } }),
      createUser: async (attributes) => {
        calls.created.push(attributes);
        if (collision && calls.created.length === 1) return { error: { code: 'email_exists' } };
        return { data: { user: { id: 'new-user-id' } } };
      },
      deleteUser: async (id) => { calls.removed.push(id); return rejectCleanup ? { error: {} } : {}; },
    } },
    from: () => ({
      select: () => ({ limit: async () => ({ data: null }) }),
      upsert: (values) => { calls.profile = values; return { select: () => ({ single: async () => ({ data: values }) }) }; },
    }),
  };
  const login = {
    auth: {
      signInWithPassword: async (credentials) => {
        calls.login = credentials;
        return rejectLogin ? { error: {} } : { data: { user: { id: 'new-user-id' }, session: {} } };
      },
      signOut: async () => { calls.signedOut++; return {}; },
    },
    from: () => ({ select: () => ({
      limit: async () => ({ data: null }),
      eq: () => ({ single: async () => ({ data: { id: 'new-user-id', is_admin: true } }) }),
    }) }),
    rpc: async () => ({ data: !rejectRole }),
  };
  const makeClient = (_url, key) => key === secret ? admin : login;
  return { calls, makeClient };
}

test('rejects public keys and service-role keys for a different project', () => {
  assert.equal(validateSecret('sb_publishable_public'), false);
  const payload = Buffer.from(JSON.stringify({ role: 'service_role', ref: 'other-project' })).toString('base64url');
  assert.equal(validateSecret(`header.${payload}.signature`), false);
  assert.equal(validateSecret(secret), true);
});

test('creates confirmed account, sets database role, and verifies actual credentials', async () => {
  const { calls, makeClient } = fixture();
  const credentials = await provisionAdmin(secret, 'public', makeClient);
  assert.equal(credentials.email, 'admin@safar.test');
  assert.equal(calls.created[0].email_confirm, true);
  assert.ok(credentials.password.length >= 24);
  assert.deepEqual(calls.login, credentials);
  assert.equal(calls.profile.is_admin, true);
  assert.equal(calls.signedOut, 1);
  assert.deepEqual(calls.removed, []);
});

test('email collision creates a new address without changing an existing account', async () => {
  const { calls, makeClient } = fixture({ collision: true });
  const result = await provisionAdmin(secret, 'public', makeClient);
  assert.match(result.email, /^admin-[a-f0-9]+@safar\.test$/);
  assert.equal(calls.created.length, 2);
  assert.equal(calls.profile.id, 'new-user-id');
});

for (const failure of ['rejectRole', 'rejectLogin']) {
  test(`${failure}: removes only the newly created account`, async () => {
    const { calls, makeClient } = fixture({ [failure]: true });
    await assert.rejects(provisionAdmin(secret, 'public', makeClient), /remove kar diya/);
    assert.deepEqual(calls.removed, ['new-user-id']);
  });
}

test('cleanup failures explicitly identify partial account', async () => {
  const { makeClient } = fixture({ rejectRole: true, rejectCleanup: true });
  await assert.rejects(provisionAdmin(secret, 'public', makeClient), /remove nahi hua \(ID: new-user-id\)/);
});

test('local HTTP setup rejects cross-origin, wrong host, missing nonce, and repeated creation', async () => {
  let provisionCount = 0;
  const { server, url } = await startSetup({ port: 0, publicKey: 'public', provision: async () => {
    provisionCount++;
    return { email: 'fake@test.invalid', password: 'not-real' };
  } });
  try {
    const page = await fetch(url);
    assert.equal(page.headers.get('cache-control'), 'no-store');
    const html = await page.text();
    const nonce = html.match(/X-Setup-Token':'([^']+)'/)[1];
    const origin = new URL(url).origin;
    const headers = { 'Content-Type': 'application/json', Origin: origin, 'X-Setup-Token': nonce };
    const send = (overrides = {}, body = JSON.stringify({ secret })) => fetch(`${url}/create`, {
      method: 'POST', headers: { ...headers, ...overrides }, body,
    });
    assert.equal((await send({ Origin: 'https://untrusted.example' })).status, 403);
    // fetch normalizes Host; raw HTTP is needed to exercise DNS rebinding protection.
    const wrongHostStatus = await new Promise((resolve, reject) => {
      const req = request(url, { headers: { Host: 'untrusted.example' } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(wrongHostStatus, 403);
    assert.equal((await send({ 'X-Setup-Token': '' })).status, 403);
    assert.equal((await send({}, 'not-json')).status, 400);
    assert.equal((await send({}, JSON.stringify({ secret: 'sb_publishable_invalid' }))).status, 400);
    assert.equal((await send({}, 'x'.repeat(9000))).status, 413);
    assert.equal(provisionCount, 0);
    const response = await send();
    assert.equal(response.status, 200);
    assert.equal((await response.json()).password, 'not-real');
    assert.equal((await send()).status, 409);
    assert.equal(provisionCount, 1);
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
});
