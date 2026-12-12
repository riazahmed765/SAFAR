import { randomUUID } from 'node:crypto';
import express, { type ErrorRequestHandler, type Request, type RequestHandler, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import swaggerUi from 'swagger-ui-express';
import type { Logger } from 'pino';
import { ZodError } from 'zod';
import { paginationSchema, refreshSchema, requestOtpSchema, verifyOtpSchema, type Role } from '@safar/shared';
import { AuthService, publicUser } from './auth-service.js';
import { AppError, unauthorized } from './errors.js';
import { hashPrivate } from './security.js';
import { openapi } from './openapi.js';
import { z } from 'zod';
import { RegistrationService } from './registration-service.js';
import { createStorage } from './storage.js';
import {FinanceService,jsonMoney} from './finance-service.js';
import {financeRouter} from './finance-router.js';
import {rideRouter} from './ride-router.js';
import {ReportService} from './report-service.js';
import {registerPush} from './wallet-notifications.js';
import {syncExistingDriverApproval} from './existing-driver-approval.js';
import {changeAccountStatus} from './account-controls.js';

const placeCache=new Map<string,{at:number;items:{label:string;latitude:number;longitude:number}[]}>();

export function createApp(auth: AuthService, logger: Logger, checkRateLimiter: () => Promise<unknown>, registration = new RegistrationService(auth.db,auth.config,createStorage(auth.config))) {
  const app = express();
  const { config, db } = auth;
  const finance=new FinanceService(db,config);
  const cookieName = config.NODE_ENV === 'production' ? '__Host-safar_refresh' : 'safar_refresh';
  const adminCookieName = config.NODE_ENV === 'production' ? '__Host-safar_admin_refresh' : 'safar_admin_refresh';
  const requestCookieName=(req:Request)=>req.get('X-Safar-Client')==='admin'?adminCookieName:cookieName;
  const cookieOptions = { httpOnly: true, secure: config.NODE_ENV === 'production', sameSite: 'strict' as const, path: config.NODE_ENV==='production'?'/':'/v1/auth' };
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY_HOPS);
  app.use(helmet());
  app.use((req, res, next) => {
    const started = Date.now();
    res.locals.requestId = randomUUID();
    res.setHeader('X-Request-ID', res.locals.requestId);
    res.on('finish', () => logger.info({ requestId: res.locals.requestId, method: req.method, route: req.route?.path ?? 'unmatched', status: res.statusCode, durationMs: Date.now() - started }, 'HTTP request'));
    const origin = req.get('origin');
    if (origin && !config.origins.includes(origin)) return next(new AppError(403, 'ORIGIN_NOT_ALLOWED', 'This browser origin is not allowed.'));
    next();
  });
  app.use(cors({ origin: config.origins, credentials: true, methods: ['GET', 'POST', 'OPTIONS'], allowedHeaders: ['Content-Type', 'Authorization','X-Safar-Client'] }));
  app.use('/v1', (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  app.use('/v1',async(req,_res,next)=>{await auth.limiter.take(`api-ip:${hashPrivate(config,req.ip??'unknown')}`,240,60);next();});
  app.post('/v1/payments/mock/webhook',express.raw({type:'application/json',limit:'16kb'}),async(req,res)=>res.json(jsonMoney(await finance.webhook(req.body,req.get('X-Provider-Signature')||''))));
  app.use(express.json({ limit: '16kb', strict: true }));
  app.use(cookieParser());

  const authenticate: RequestHandler = async (req, res, next) => {
    const header = req.get('authorization');
    if (!header?.startsWith('Bearer ')||header.length>4096) throw unauthorized();
    res.locals.identity = await auth.authenticate(header.slice(7));
    next();
  };
  const requireRole = (role: Role): RequestHandler => (_req, res, next) => {
    if (!res.locals.identity.user.roles.includes(role)) throw new AppError(403, 'FORBIDDEN', 'This account does not have access to this feature.');
    next();
  };
  const requireVerified: RequestHandler = async (_req, res, next) => {
    const driver = await db.driverProfile.findUnique({ where: { userId: res.locals.identity.user.id } });
    if (driver?.status !== 'VERIFIED') throw new AppError(403, 'DRIVER_NOT_VERIFIED', 'Admin verification is required before driver features are available.');
    res.locals.driver = driver;
    next();
  };
  const refreshInput = (req: Request) => {
    const body = refreshSchema.parse(req.body ?? {});
    const cookie = req.cookies[requestCookieName(req)] as unknown;
    if (cookie !== undefined) {
      if (body.refreshToken || typeof cookie !== 'string' || cookie.length < 40 || cookie.length > 256) throw unauthorized();
      if (!req.get('origin') || !config.origins.includes(req.get('origin')!)) throw new AppError(403, 'ORIGIN_REQUIRED', 'An allowed browser origin is required.');
      return { token: cookie, source: req.get('X-Safar-Client')==='admin'?'ADMIN_WEB' as const:'WEB' as const };
    }
    return { token: body.refreshToken, source: 'NATIVE' as const };
  };
  app.use('/v1',financeRouter(finance,authenticate,requireRole,auth.limiter));
  app.use('/v1/rides',rideRouter(finance,authenticate,registration));
  app.post('/v1/account/sync-driver-approval',authenticate,requireRole('DRIVER'),async(req,res)=>{
    const input=z.object({accessToken:z.string().min(40).max(12000)}).strict().parse(req.body);
    await auth.limiter.take(`driver-approval-sync:${res.locals.identity.user.id}`,6,60);
    res.json(await syncExistingDriverApproval(registration,res.locals.identity.user.id,input.accessToken));
  });
  app.get('/v1/account/overview',authenticate,async(_req,res)=>{
    const uid=res.locals.identity.user.id;
    const user=await db.user.findUniqueOrThrow({where:{id:uid},select:{id:true,fullName:true,phone:true,profilePhotoId:true,status:true,roles:true,driver:{select:{status:true,presence:{select:{isOnline:true,lastSeenAt:true}},vehicle:{select:{category:true,make:true,model:true,color:true,plateNumber:true}}}}}});
    const photo=user.profilePhotoId?await registration.image(uid,false,user.profilePhotoId).catch(()=>null):null;
    const rides=await db.ride.groupBy({by:['status'],where:{OR:[{passengerId:uid},{driverId:uid}]},_count:true,_sum:{acceptedFarePaise:true}});
    const rating=await db.rating.aggregate({where:{recipientId:uid},_avg:{score:true},_count:true});
    res.json(jsonMoney({user,photo:photo?.dataUri??null,rides:rides.map(r=>({status:r.status,count:r._count,farePaise:r._sum.acceptedFarePaise??0n})),rating:rating._avg.score,ratingCount:rating._count,activity:rides.some(r=>['ACCEPTED','ARRIVED','STARTED'].includes(r.status))?'ON_RIDE':user.driver?.presence?.isOnline&&user.driver.presence.lastSeenAt.getTime()>Date.now()-90000?'ONLINE':'OFFLINE',wallet:user.roles.includes('DRIVER')?await finance.overview(uid):null}));
  });
  app.post('/v1/push-device',authenticate,async(req,res)=>res.json(await registerPush(db,config,res.locals.identity.session.id,req.body)));
  app.post('/v1/push-device/disable',authenticate,async(_req,res)=>{await db.pushDevice.deleteMany({where:{sessionId:res.locals.identity.session.id}});res.json({disabled:true});});
  app.get('/v1/account/ratings',authenticate,async(req,res)=>{
    const q=paginationSchema.parse(req.query),rows=await db.rating.findMany({where:{recipientId:res.locals.identity.user.id,...(q.cursor?{id:{gt:q.cursor}}:{})},select:{id:true,score:true,comment:true,createdAt:true,rideId:true},orderBy:{id:'asc'},take:q.limit+1});res.json({items:rows.slice(0,q.limit),nextCursor:rows.length>q.limit?rows[q.limit-1].id:null});
  });
  app.get('/v1/notifications',authenticate,async(req,res)=>{
    const q=paginationSchema.parse(req.query),wallet=await db.wallet.findUnique({where:{userId:res.locals.identity.user.id}});
    if(!wallet)return res.json({items:[],unread:0,nextCursor:null});
    const cursor=q.cursor?await db.walletNotification.findFirst({where:{id:q.cursor,walletId:wallet.id}}):null;
    if(q.cursor&&!cursor)throw new AppError(404,'NOT_FOUND','Notification page not found.');
    const rows=await db.walletNotification.findMany({where:{walletId:wallet.id,...(cursor?{OR:[{createdAt:{lt:cursor.createdAt}},{createdAt:cursor.createdAt,id:{lt:cursor.id}}]}:{})},orderBy:[{createdAt:'desc'},{id:'desc'}],take:q.limit+1});res.json({items:rows.slice(0,q.limit),nextCursor:rows.length>q.limit?rows[q.limit-1].id:null,unread:await db.walletNotification.count({where:{walletId:wallet.id,readAt:null}})});
  });
  app.post('/v1/notifications/:id/read',authenticate,async(req,res)=>{const id=z.uuid().parse(req.params.id);await db.walletNotification.updateMany({where:{id,wallet:{userId:res.locals.identity.user.id}},data:{readAt:new Date()}});res.json({saved:true});});
  app.get('/v1/admin/ratings',authenticate,requireRole('ADMIN'),async(req,res)=>{
    const q=paginationSchema.extend({driverId:z.uuid().optional()}).parse(req.query),rows=await db.rating.findMany({where:{...(q.driverId?{recipientId:q.driverId}:{}),...(q.cursor?{id:{gt:q.cursor}}:{})},select:{id:true,score:true,comment:true,createdAt:true,rideId:true,recipient:{select:{fullName:true,phone:true}},author:{select:{fullName:true}}},orderBy:{id:'asc'},take:q.limit+1});res.json({items:rows.slice(0,q.limit),nextCursor:rows.length>q.limit?rows[q.limit-1].id:null});
  });
  const reports=new ReportService(db);
  app.get('/v1/admin/reports',authenticate,requireRole('ADMIN'),async(req,res)=>{
    await auth.limiter.take(`reports:${res.locals.identity.user.id}`,20,60);
    res.json(await reports.generate(res.locals.identity.user.id,req.query));
  });
  const sendTokens = (res: Response, result: Awaited<ReturnType<AuthService['refresh']>>) => {
    const { clientType, refreshToken, refreshExpiresAt, ...body } = result;
    if (clientType !== 'NATIVE') res.cookie(clientType==='ADMIN_WEB'?adminCookieName:cookieName, refreshToken, { ...cookieOptions, expires: refreshExpiresAt });
    res.json({ ...body, ...(clientType === 'NATIVE' ? { refreshToken } : {}) });
  };

  app.get('/health/live', (_req, res) => res.json({ status: 'ok' }));
  app.get('/health/ready', async (_req, res) => {
    const results = await Promise.allSettled([db.$queryRaw`SELECT 1`, checkRateLimiter()]);
    if (results.some((result) => result.status === 'rejected')) throw new AppError(503, 'NOT_READY', 'A required service is unavailable.');
    res.json({ status: 'ready' });
  });
  if(config.NODE_ENV!=='production'){
    app.get('/openapi.json', (_req, res) => res.json(openapi));
    app.use('/docs', helmet({ contentSecurityPolicy: false }), swaggerUi.serve, swaggerUi.setup(openapi, { swaggerOptions: { persistAuthorization: false } }));
  }

  app.post('/v1/auth/otp/request', async (req, res) => res.status(202).json(await auth.requestOtp(requestOtpSchema.parse(req.body), req.ip ?? 'unknown')));
  app.post('/v1/auth/admin/password',async(req,res)=>{const input=z.object({email:z.email().max(254).transform(v=>v.toLowerCase()),password:z.string().min(1).max(1024)}).strict().parse(req.body);sendTokens(res,await auth.adminPassword(input.email,input.password,req.ip??'unknown'));});
  app.post('/v1/auth/supabase/exchange',async(req,res)=>{const input=z.object({accessToken:z.string().min(40).max(12000)}).strict().parse(req.body);sendTokens(res,await auth.exchangeSupabase(input.accessToken,req.ip??'unknown'));});
  app.post('/v1/account/link-email',authenticate,async(req,res)=>{const input=z.object({accessToken:z.string().min(40).max(12000)}).strict().parse(req.body);res.json(await auth.linkMember(res.locals.identity.user.id,input.accessToken));});
  app.post('/v1/auth/member/exchange',async(req,res)=>{const input=z.object({accessToken:z.string().min(40).max(12000),client:z.enum(['WEB','NATIVE'])}).strict().parse(req.body);sendTokens(res,await auth.exchangeMember(input.accessToken,input.client,req.ip??'unknown'));});
  app.post('/v1/auth/member/status',async(req,res)=>{
    await auth.limiter.take(`member-status:${hashPrivate(config,req.ip??'unknown')}`,120,60);
    const input=z.object({accessToken:z.string().min(40).max(12000),fullName:z.string().trim().min(2).max(100).optional(),contactPhone:z.string().regex(/^\+923\d{9}$/).optional()}).strict().parse(req.body);
    res.json(await auth.memberStatus(input.accessToken,{fullName:input.fullName,contactPhone:input.contactPhone}));
  });
  app.get('/v1/places/search',authenticate,requireRole('PASSENGER'),async(req,res)=>{
    const q=z.string().trim().min(3).max(120).parse(req.query.q),key=q.toLocaleLowerCase();
    const hit=placeCache.get(key);if(hit&&Date.now()-hit.at<30*60_000)return res.json({items:hit.items});
    await auth.limiter.take('safar-nominatim-global',1,1);
    let response:globalThis.Response;
    try{const url=new URL(config.NOMINATIM_SEARCH_URL);url.searchParams.set('format','jsonv2');url.searchParams.set('q',q);url.searchParams.set('countrycodes','pk');url.searchParams.set('limit','5');url.searchParams.set('addressdetails','0');response=await fetch(url,{headers:{'User-Agent':'SAFAR/0.1 (SAFAR ride booking app)','Accept-Language':'en'},signal:AbortSignal.timeout(8000),redirect:'error'});}catch{throw new AppError(503,'PLACES_UNAVAILABLE','Area search is temporarily unavailable. You can still pin the location on the map.');}
    if(!response.ok)throw new AppError(503,'PLACES_UNAVAILABLE','Area search is temporarily unavailable. You can still pin the location on the map.');
    const raw=z.array(z.object({display_name:z.string(),lat:z.string(),lon:z.string()})).safeParse(await response.json());
    if(!raw.success)throw new AppError(503,'PLACES_UNAVAILABLE','Area search returned an invalid response.');
    const items=raw.data.map(v=>({label:v.display_name,latitude:Number(v.lat),longitude:Number(v.lon)})).filter(v=>Number.isFinite(v.latitude)&&Number.isFinite(v.longitude));
    if(placeCache.size>=500)placeCache.delete(placeCache.keys().next().value!);
    placeCache.set(key,{at:Date.now(),items});res.json({items});
  });
  app.post('/v1/auth/otp/verify', async (req, res) => {
    const input = verifyOtpSchema.parse(req.body);
    sendTokens(res, await auth.verifyOtp(input.challengeId, input.code, req.ip ?? 'unknown'));
  });
  app.post('/v1/auth/refresh', async (req, res) => {
    await auth.limiter.take(`refresh:${hashPrivate(config, req.ip ?? 'unknown')}`, 60, 60);
    const input = refreshInput(req);
    if (!input.token) throw unauthorized();
    try { sendTokens(res, await auth.refresh(input.token, input.source)); }
    catch (error) { if (error instanceof AppError && error.status === 401) res.clearCookie(requestCookieName(req), cookieOptions); throw error; }
  });
  app.post('/v1/auth/logout', async (req, res) => {
    const input = refreshInput(req);
    await auth.logout(input.token, input.source);
    res.clearCookie(requestCookieName(req), cookieOptions).status(204).end();
  });
  app.post('/v1/auth/logout-all', authenticate, async (req, res) => {
    await auth.logoutAll(res.locals.identity.user.id);
    res.clearCookie(requestCookieName(req), cookieOptions).status(204).end();
  });
  app.get('/v1/me', authenticate, (_req, res) => res.json({ user: publicUser(res.locals.identity.user) }));
  app.post('/v1/documents/:kind',authenticate,express.raw({type:['image/jpeg','image/png','image/webp'],limit:'5mb'}),async(req,res)=>{
    await auth.limiter.take(`upload:${res.locals.identity.user.id}`,30,3600);
    res.status(201).json(await registration.upload(res.locals.identity.user.id,req.params.kind,req.body));
  });
  app.get('/v1/documents/:id',authenticate,async(req,res)=>res.json(await registration.image(res.locals.identity.user.id,res.locals.identity.user.roles.includes('ADMIN'),String(req.params.id))));
  app.get('/v1/registration',authenticate,async(_req,res)=>res.json(await registration.view(res.locals.identity.user.id)));
  app.post('/v1/registration/passenger',authenticate,requireRole('PASSENGER'),async(req,res)=>res.json(await registration.passenger(res.locals.identity.user.id,req.body)));
  app.post('/v1/registration/driver',authenticate,requireRole('DRIVER'),async(req,res)=>res.json(await registration.submit(res.locals.identity.user.id,req.body)));
  app.get('/v1/profile-requests',authenticate,async(req,res)=>res.json(await registration.requests(res.locals.identity.user.id,false,paginationSchema.parse(req.query))));
  app.post('/v1/profile-requests',authenticate,async(req,res)=>res.status(201).json(await registration.requestChanges(res.locals.identity.user.id,req.body)));
  app.get('/v1/admin/drivers',authenticate,requireRole('ADMIN'),async(req,res)=>{
    const query=paginationSchema.extend({status:z.enum(['PENDING','VERIFIED','REJECTED','SUSPENDED']).optional(),search:z.string().trim().max(100).optional()}).parse(req.query);
    res.json(await registration.listDrivers(query));
  });
  app.get('/v1/admin/drivers/:id',authenticate,requireRole('ADMIN'),async(req,res)=>res.json(await registration.driverDetail(res.locals.identity.user.id,String(req.params.id))));
  app.post('/v1/admin/drivers/:id/review',authenticate,requireRole('ADMIN'),async(req,res)=>res.json(await registration.review(res.locals.identity.user.id,String(req.params.id),req.body)));
  app.get('/v1/admin/profile-requests',authenticate,requireRole('ADMIN'),async(req,res)=>res.json(await registration.requests(res.locals.identity.user.id,true,paginationSchema.extend({status:z.enum(['PENDING','APPROVED','REJECTED']).optional()}).parse(req.query))));
  app.post('/v1/admin/profile-requests/:id/review',authenticate,requireRole('ADMIN'),async(req,res)=>res.json(await registration.reviewChanges(res.locals.identity.user.id,String(req.params.id),req.body)));
  app.get('/v1/passenger/status', authenticate, requireRole('PASSENGER'), (_req, res) => res.json({ role: 'PASSENGER', phase: 1, bookingAvailable: false }));
  app.get('/v1/driver/status', authenticate, requireRole('DRIVER'), async (_req, res) => {
    const driver = await db.driverProfile.findUnique({ where: { userId: res.locals.identity.user.id } });
    res.json({ status: driver?.status ?? 'PENDING', rejectedAt: driver?.rejectedAt, canReapplyAt: driver?.canReapplyAt, rejectionReason: driver?.rejectionReason, onlineFeatureAvailable: false });
  });
  app.get('/v1/driver/eligibility', authenticate, requireRole('DRIVER'), requireVerified, (_req, res) => res.json({ verificationEligible: true, onlineFeatureAvailable: false }));
  app.get('/v1/admin/status', authenticate, requireRole('ADMIN'), (_req, res) => res.json({ role: 'ADMIN', phase: 2, verificationAvailable: true }));
  app.get('/v1/admin/users', authenticate, requireRole('ADMIN'), async (req, res) => {
    const { limit, cursor } = paginationSchema.parse(req.query);
    const rows = await db.user.findMany({ where: cursor ? { id: { gt: cursor } } : {}, orderBy: { id: 'asc' }, take: limit + 1 });
    const items = rows.slice(0, limit);
    res.json({ items: items.map(publicUser), nextCursor: rows.length > limit ? items.at(-1)!.id : null });
  });
  app.post('/v1/admin/users/:id/status',authenticate,requireRole('ADMIN'),async(req,res)=>{
    res.json(await changeAccountStatus(db,res.locals.identity.user.id,z.uuid().parse(req.params.id),req.body));
  });
  app.use((_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'Endpoint not found.')));
  const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    if (res.headersSent) return;
    let failure: AppError;
    if (error instanceof ZodError) failure = new AppError(400, 'VALIDATION_ERROR', 'Check the request fields and try again.');
    else if (error instanceof AppError) failure = error;
    else if (error?.code==='P2002') failure = new AppError(409,'VALUE_UNAVAILABLE','This value or payment reference has already been used.');
    else if (error?.code==='P2025') failure = new AppError(404,'NOT_FOUND','The requested record was not found.');
    else if (error?.type === 'entity.parse.failed') failure = new AppError(400, 'INVALID_JSON', 'Invalid JSON body.');
    else if (error?.type === 'entity.too.large') failure = new AppError(413, 'BODY_TOO_LARGE', 'Request body is too large.');
    else { failure = new AppError(500, 'INTERNAL_ERROR', 'The request could not be completed.'); logger.error({ requestId: res.locals.requestId }, 'Unhandled request failure'); }
    if (failure.retryAfter) res.setHeader('Retry-After', failure.retryAfter);
    res.status(failure.status).json({ error: { code: failure.code, message: failure.message, requestId: res.locals.requestId } });
  };
  app.use(errorHandler);
  return app;
}
