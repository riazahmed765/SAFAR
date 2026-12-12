import { createServer } from 'node:http';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import pino from 'pino';
import { io as connectSocket, type Socket } from 'socket.io-client';
import { AuthService } from '../src/auth-service.js';
import { createApp } from '../src/app.js';
import { createRealtime } from '../src/realtime.js';
import { MockOtpProvider } from '../src/otp-provider.js';
import { hashToken } from '../src/security.js';
import { createTestDatabase, testConfig, TestRateLimiter } from './helpers.js';

let fixture: Awaited<ReturnType<typeof createTestDatabase>>;
let app: ReturnType<typeof createApp>;
let auth: AuthService;
let limiter: TestRateLimiter;
let logs: string[];
const phone = '+923001234567';
beforeAll(async () => { fixture = await createTestDatabase(); });
afterAll(async () => { await fixture?.close(); });
beforeEach(async () => {
  await fixture.db.$executeRawUnsafe('TRUNCATE TABLE users, otp_challenges CASCADE');
  limiter = new TestRateLimiter();
  logs = [];
  const stream = new Writable({ write(chunk, _encoding, done) { logs.push(chunk.toString()); done(); } });
  auth = new AuthService(fixture.db, testConfig(fixture.url), limiter, new MockOtpProvider());
  app = createApp(auth, pino({ level: 'info' }, stream), async () => 'PONG');
});

async function challenge(role = 'PASSENGER', client = 'NATIVE', mobile = phone) {
  const response = await request(app).post('/v1/auth/otp/request').send({ phone: mobile, role, client });
  expect(response.status).toBe(202);
  return response.body as { challengeId: string; developmentCode?: string };
}
async function login(role = 'PASSENGER', client = 'NATIVE', mobile = phone) {
  const otp = await challenge(role, client, mobile);
  const response = await request(app).post('/v1/auth/otp/verify').send({ challengeId: otp.challengeId, code: otp.developmentCode });
  expect(response.status).toBe(200);
  return response;
}
const bearer = (token: string) => `Bearer ${token}`;

describe('phone OTP and sessions against PostgreSQL', () => {
  it('creates a passenger and stores only OTP/refresh hashes; logs contain no credentials', async () => {
    const otp = await challenge();
    const result = await request(app).post('/v1/auth/otp/verify').send({ challengeId: otp.challengeId, code: otp.developmentCode });
    expect(result.status).toBe(200);
    expect(result.body.user).toMatchObject({ phone, roles: ['PASSENGER'], onboardingRequired: true });
    expect((await request(app).get('/v1/me').set('Authorization', bearer(result.body.accessToken))).body.user.id).toBe(result.body.user.id);
    const stored = await fixture.db.refreshToken.findFirstOrThrow();
    expect(stored.tokenHash).toBe(hashToken(result.body.refreshToken));
    const savedOtp = await fixture.db.otpChallenge.findUniqueOrThrow({ where: { id: otp.challengeId } });
    expect(savedOtp.codeHash).not.toBe(otp.developmentCode);
    expect(savedOtp.consumedAt).not.toBeNull();
    const log = logs.join('');
    for (const secret of [phone, otp.developmentCode!, result.body.accessToken, result.body.refreshToken]) expect(log).not.toContain(secret);
  });

  it('does not permit ADMIN self-registration or role injection', async () => {
    const adminOtp = await challenge('ADMIN');
    expect(adminOtp.developmentCode).toBeUndefined();
    expect((await request(app).post('/v1/auth/otp/verify').send({ challengeId: adminOtp.challengeId, code: '123456' })).status).toBe(400);
    expect(await fixture.db.user.count()).toBe(0);
    limiter.advance(61000);
    const otp = await challenge();
    expect((await request(app).post('/v1/auth/otp/verify').send({ challengeId: otp.challengeId, code: otp.developmentCode, role: 'ADMIN' })).status).toBe(400);
    const response = await request(app).post('/v1/auth/otp/verify').send({ challengeId: otp.challengeId, code: otp.developmentCode });
    expect(response.status).toBe(200);
    expect(response.body.user.roles).toEqual(['PASSENGER']);
    expect((await request(app).get('/v1/admin/users').set('Authorization', bearer(response.body.accessToken))).status).toBe(403);
  });

  it('requires authentication and enforces role checks on passenger and driver endpoints', async () => {
    expect((await request(app).get('/v1/me')).status).toBe(401);
    const signedIn = await login();
    expect((await request(app).get('/v1/passenger/status').set('Authorization', bearer(signedIn.body.accessToken))).status).toBe(200);
    expect((await request(app).get('/v1/driver/status').set('Authorization', bearer(signedIn.body.accessToken))).status).toBe(403);
    expect((await request(app).patch('/v1/me').set('Authorization', bearer(signedIn.body.accessToken)).send({ fullName: 'Bypass attempt' })).status).toBe(404);
  });

  it('creates drivers as PENDING and gates VERIFIED/SUSPENDED server-side', async () => {
    const signedIn = await login('DRIVER');
    const header = bearer(signedIn.body.accessToken);
    expect((await request(app).get('/v1/driver/status').set('Authorization', header)).body.status).toBe('PENDING');
    expect((await request(app).get('/v1/driver/eligibility').set('Authorization', header)).status).toBe(403);
    await fixture.db.driverProfile.update({ where: { userId: signedIn.body.user.id }, data: { status: 'VERIFIED' } });
    expect((await request(app).get('/v1/driver/eligibility').set('Authorization', header)).status).toBe(200);
    await fixture.db.driverProfile.update({ where: { userId: signedIn.body.user.id }, data: { status: 'SUSPENDED' } });
    expect((await request(app).get('/v1/driver/eligibility').set('Authorization', header)).status).toBe(403);
  });

  it('requires a rejection reason and a full 24-hour reapply window at the database boundary', async () => {
    const signedIn = await login('DRIVER');
    const where = { userId: signedIn.body.user.id };
    const rejectedAt = new Date();
    await expect(fixture.db.driverProfile.update({ where, data: { status: 'REJECTED' } })).rejects.toThrow();
    await expect(fixture.db.driverProfile.update({ where, data: { status: 'REJECTED', rejectedAt, rejectionReason: 'Document is unreadable', canReapplyAt: new Date(rejectedAt.getTime() + 23 * 3600000) } })).rejects.toThrow();
    const saved = await fixture.db.driverProfile.update({ where, data: { status: 'REJECTED', rejectedAt, rejectionReason: 'Document is unreadable', canReapplyAt: new Date(rejectedAt.getTime() + 24 * 3600000) } });
    expect(saved.canReapplyAt!.getTime() - saved.rejectedAt!.getTime()).toBe(86400000);
    const response = await request(app).get('/v1/driver/status').set('Authorization', bearer(signedIn.body.accessToken));
    expect(response.body.rejectionReason).toBe('Document is unreadable');
  });

  it('prevents rewriting or deleting authentication audit history', async () => {
    await login();
    const audit = await fixture.db.auditLog.findFirstOrThrow();
    await expect(fixture.db.auditLog.update({ where: { id: audit.id }, data: { action: 'REWRITTEN' } })).rejects.toThrow();
    await expect(fixture.db.auditLog.delete({ where: { id: audit.id } })).rejects.toThrow();
    expect((await fixture.db.auditLog.findUniqueOrThrow({ where: { id: audit.id } })).action).toBe('AUTH_LOGIN');
  });

  it('persists failed OTP attempts and blocks even the correct code after the limit', async () => {
    const otp = await challenge();
    const wrong = otp.developmentCode === '000000' ? '111111' : '000000';
    for (let attempt = 0; attempt < 5; attempt++) expect((await request(app).post('/v1/auth/otp/verify').send({ challengeId: otp.challengeId, code: wrong })).status).toBe(400);
    const saved = await fixture.db.otpChallenge.findUniqueOrThrow({ where: { id: otp.challengeId } });
    expect(saved.attempts).toBe(5);
    expect(saved.invalidatedAt).not.toBeNull();
    expect((await request(app).post('/v1/auth/otp/verify').send({ challengeId: otp.challengeId, code: otp.developmentCode })).status).toBe(400);
  });

  it('expires OTPs and invalidates the old challenge when a new one is requested', async () => {
    const otp = await challenge();
    await fixture.db.otpChallenge.update({ where: { id: otp.challengeId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await request(app).post('/v1/auth/otp/verify').send({ challengeId: otp.challengeId, code: otp.developmentCode })).status).toBe(400);
    limiter.advance(61000);
    const next = await challenge();
    expect((await fixture.db.otpChallenge.findUniqueOrThrow({ where: { id: otp.challengeId } })).invalidatedAt).not.toBeNull();
    expect((await request(app).post('/v1/auth/otp/verify').send({ challengeId: next.challengeId, code: next.developmentCode })).status).toBe(200);
  });

  it('rate-limits resend by normalized phone and ignores an untrusted forwarded IP', async () => {
    await challenge();
    const response = await request(app).post('/v1/auth/otp/request').set('X-Forwarded-For', '203.0.113.8').send({ phone: '03001234567', role: 'PASSENGER', client: 'NATIVE' });
    expect(response.status).toBe(429);
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('consumes an OTP only once when verification requests race', async () => {
    const otp = await challenge();
    const body = { challengeId: otp.challengeId, code: otp.developmentCode };
    const responses = await Promise.all([request(app).post('/v1/auth/otp/verify').send(body), request(app).post('/v1/auth/otp/verify').send(body)]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(await fixture.db.authSession.count()).toBe(1);
  });

  it('rotates refresh tokens; a replay revokes access and every token in that session', async () => {
    const first = await login();
    const rotated = await request(app).post('/v1/auth/refresh').send({ refreshToken: first.body.refreshToken });
    expect(rotated.status).toBe(200);
    expect(rotated.body.refreshToken).not.toBe(first.body.refreshToken);
    expect((await request(app).post('/v1/auth/refresh').send({ refreshToken: first.body.refreshToken })).status).toBe(401);
    expect((await request(app).get('/v1/me').set('Authorization', bearer(rotated.body.accessToken))).status).toBe(401);
    expect((await request(app).post('/v1/auth/refresh').send({ refreshToken: rotated.body.refreshToken })).status).toBe(401);
    expect(await fixture.db.auditLog.count({ where: { action: 'AUTH_REFRESH_REPLAY' } })).toBe(1);
  });

  it('uses HttpOnly web cookies, enforces Origin and prevents web/native refresh confusion', async () => {
    const signedIn = await login('PASSENGER', 'WEB');
    expect(signedIn.body.refreshToken).toBeUndefined();
    const setCookie = signedIn.headers['set-cookie'][0] as string;
    expect(setCookie).toContain('HttpOnly'); expect(setCookie).toContain('SameSite=Strict');
    const cookie = setCookie.split(';')[0];
    expect((await request(app).post('/v1/auth/refresh').set('Cookie', cookie).send({})).status).toBe(403);
    expect((await request(app).post('/v1/auth/refresh').set('Cookie', cookie).set('Origin', 'https://untrusted.example').send({})).status).toBe(403);
    const raw = decodeURIComponent(cookie.slice(cookie.indexOf('=') + 1));
    expect((await request(app).post('/v1/auth/refresh').send({ refreshToken: raw })).status).toBe(401);
    const refreshed = await request(app).post('/v1/auth/refresh').set('Cookie', cookie).set('Origin', 'http://localhost:3000').send({});
    expect(refreshed.status).toBe(200); expect(refreshed.body.refreshToken).toBeUndefined();
  });

  it('revokes sessions on logout and rejects a newly blocked user immediately', async () => {
    const signedIn = await login();
    expect((await request(app).post('/v1/auth/logout').send({ refreshToken: signedIn.body.refreshToken })).status).toBe(204);
    expect((await request(app).get('/v1/me').set('Authorization', bearer(signedIn.body.accessToken))).status).toBe(401);
    limiter.advance(61000);
    const another = await login();
    await fixture.db.user.update({ where: { id: another.body.user.id }, data: { status: 'BLOCKED' } });
    expect((await request(app).get('/v1/me').set('Authorization', bearer(another.body.accessToken))).status).toBe(401);
    expect((await request(app).post('/v1/auth/refresh').send({ refreshToken: another.body.refreshToken })).status).toBe(401);
  });

  it('supports existing admin OTP login and cursor pagination without privilege fields leaking', async () => {
    await fixture.db.user.create({ data: { phone, roles: ['ADMIN'], phoneVerifiedAt: new Date() } });
    await fixture.db.user.create({ data: { phone: '+923001234568', roles: ['PASSENGER'] } });
    const admin = await login('ADMIN');
    const header = bearer(admin.body.accessToken);
    const first = await request(app).get('/v1/admin/users?limit=1').set('Authorization', header);
    expect(first.status).toBe(200); expect(first.body.items).toHaveLength(1); expect(first.body.nextCursor).toBeTruthy();
    const second = await request(app).get(`/v1/admin/users?limit=1&cursor=${first.body.nextCursor}`).set('Authorization', header);
    expect(second.body.items).toHaveLength(1); expect(second.body.items[0].id).not.toBe(first.body.items[0].id); expect(second.body.nextCursor).toBeNull();
    expect((await request(app).get('/v1/admin/users?limit=1000').set('Authorization', header)).status).toBe(400);
  });

  it('validates bodies, CORS, JSON and public health/docs routes', async () => {
    expect((await request(app).post('/v1/auth/otp/request').send({ phone: 'bad', role: 'PASSENGER' })).status).toBe(400);
    expect((await request(app).post('/v1/auth/otp/request').set('Content-Type', 'application/json').send('{bad')).status).toBe(400);
    expect((await request(app).post('/v1/auth/otp/request').set('Origin', 'https://attacker.example').send({ phone, role: 'PASSENGER' })).status).toBe(403);
    expect((await request(app).get('/health/ready')).status).toBe(200);
    expect((await request(app).get('/openapi.json')).body.openapi).toBe('3.0.3');
    expect((await request(app).get('/does-not-exist')).status).toBe(404);
  });

  it('authenticates realtime connections and drops a revoked session on the next packet', async () => {
    const signedIn = await login();
    const http = createServer(app);
    const io = createRealtime(http, auth);
    await new Promise<void>((done) => http.listen(0, '127.0.0.1', done));
    const address = http.address() as { port: number };
    const sockets: Socket[] = [];
    try {
      const bad = connectSocket(`http://127.0.0.1:${address.port}`, { transports: ['websocket'], autoConnect: false, reconnection: false, auth: { token: 'invalid' } }); sockets.push(bad);
      const rejected = new Promise<string>((done) => bad.once('connect_error', (error) => done(error.message)));
      bad.connect(); expect(await rejected).toBe('UNAUTHENTICATED');
      const good = connectSocket(`http://127.0.0.1:${address.port}`, { transports: ['websocket'], autoConnect: false, reconnection: false, auth: { token: signedIn.body.accessToken } }); sockets.push(good);
      const connected = new Promise<{ userId: string }>((done) => good.once('session:ready', done)); good.connect();
      expect((await connected).userId).toBe(signedIn.body.user.id);
      await request(app).post('/v1/auth/logout').send({ refreshToken: signedIn.body.refreshToken });
      const disconnected = new Promise<void>((done) => good.once('disconnect', () => done())); good.emit('system:ping', () => {}); await disconnected;
      expect(good.connected).toBe(false);
    } finally { sockets.forEach((socket) => socket.disconnect()); await new Promise<void>((done) => io.close(() => done())); }
  });
});
