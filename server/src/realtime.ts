import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import type { Redis } from 'ioredis';
import type { AuthService } from './auth-service.js';

export function createRealtime(server: HttpServer, auth: AuthService, redis?: { pub: Redis; sub: Redis }) {
  const io = new Server(server, { cors: { origin: auth.config.origins, credentials: true }, maxHttpBufferSize: 16384,
    allowRequest: (req, callback) => callback(null, !req.headers.origin || auth.config.origins.includes(req.headers.origin)) });
  if (redis) io.adapter(createAdapter(redis.pub, redis.sub));
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (typeof token !== 'string' || token.length > 4096) throw new Error();
      socket.data.identity = await auth.authenticate(token);
      socket.data.token = token;
      next();
    } catch { next(new Error('UNAUTHENTICATED')); }
  });
  io.on('connection', (socket) => {
    const identity = socket.data.identity as Awaited<ReturnType<AuthService['authenticate']>>;
    // Room membership is server-owned; clients cannot join another user's room.
    void socket.join(`user:${identity.user.id}`);
    socket.emit('session:ready', { userId: identity.user.id, roles: identity.user.roles });
    const expiration = setTimeout(() => socket.disconnect(true), Math.max(0, identity.expiresAt - Date.now()));
    expiration.unref();
    socket.use(async (_packet, next) => {
      try { await auth.authenticate(socket.data.token); next(); }
      catch { next(new Error('UNAUTHENTICATED')); socket.disconnect(true); }
    });
    socket.on('system:ping', (ack) => { if (typeof ack === 'function') ack({ ok: true }); });
    socket.on('disconnect', () => clearTimeout(expiration));
  });
  return io;
}
