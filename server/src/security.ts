import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import type { Config } from './config.js';
import { unauthorized } from './errors.js';

export function hashToken(token: string) { return createHash('sha256').update(token).digest('hex'); }
export function hashPrivate(config: Config, value: string) { return createHmac('sha256', config.OTP_HASH_SECRET).update(value).digest('hex'); }
export function otpDigest(config: Config, id: string, phone: string, code: string) { return hashPrivate(config, `${id}:${phone}:${code}`); }
export function equalHash(a: string, b: string) { return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b)); }
export function newRefreshToken() { return randomBytes(48).toString('base64url'); }
export async function signAccess(config: Config, userId: string, sessionId: string) {
  return new SignJWT({ sid: sessionId }).setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(userId).setIssuer(config.JWT_ISSUER).setAudience(config.JWT_AUDIENCE)
    .setIssuedAt().setJti(randomBytes(16).toString('hex'))
    .setExpirationTime(`${config.ACCESS_TOKEN_TTL_SECONDS}s`).sign(new TextEncoder().encode(config.JWT_SECRET));
}
export async function verifyAccess(config: Config, token: string) {
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(config.JWT_SECRET), {
      algorithms: ['HS256'], issuer: config.JWT_ISSUER, audience: config.JWT_AUDIENCE, requiredClaims: ['sub', 'sid', 'exp', 'iat', 'jti'],
    });
    if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string' || typeof payload.exp !== 'number') throw unauthorized();
    return { userId: payload.sub, sessionId: payload.sid, expiresAt: payload.exp * 1000 };
  } catch { throw unauthorized(); }
}
