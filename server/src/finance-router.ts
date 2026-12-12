import {Router,type RequestHandler} from 'express';
import {z} from 'zod';
import {paginationSchema,type Role} from '@safar/shared';
import {FinanceService,jsonMoney} from './finance-service.js';
import type {RateLimiter} from './rate-limit.js';
import {registerPush} from './wallet-notifications.js';
export function financeRouter(finance:FinanceService,authenticate:RequestHandler,requireRole:(role:Role)=>RequestHandler,limiter:RateLimiter){
 const router=Router(),driver=Router(),admin=Router();
 const result=(res:Parameters<RequestHandler>[1],value:unknown)=>res.json(jsonMoney(value));
 const limit:RequestHandler=async(_req,res,next)=>{await limiter.take(`finance:${res.locals.identity.user.id}`,30,60);next();};
 const listQuery=paginationSchema.extend({status:z.enum(['PENDING','PROCESSING','SUCCEEDED','REJECTED','FAILED']).optional(),driverId:z.uuid().optional()});
 driver.use(authenticate,requireRole('DRIVER'));
 driver.get('/',async(_req,res)=>result(res,await finance.overview(res.locals.identity.user.id)));
 driver.get('/eligibility',async(_req,res)=>result(res,await finance.assertOnlineEligible(res.locals.identity.user.id)));
 driver.get('/notifications',async(req,res)=>result(res,await finance.notifications(res.locals.identity.user.id,paginationSchema.parse(req.query))));
 driver.post('/push-device',limit,async(req,res)=>result(res,await registerPush(finance.db,finance.config,res.locals.identity.session.id,req.body)));
 driver.post('/push-device/disable',async(_req,res)=>{await finance.db.pushDevice.deleteMany({where:{sessionId:res.locals.identity.session.id}});result(res,{disabled:true});});
 driver.post('/notifications/:id/read',async(req,res)=>result(res,await finance.readNotification(res.locals.identity.user.id,String(req.params.id))));
 driver.get('/transactions',async(req,res)=>result(res,await finance.transactions(res.locals.identity.user.id,paginationSchema.parse(req.query))));
 driver.post('/top-ups',limit,async(req,res)=>result(res.status(201),await finance.createTopUp(res.locals.identity.user.id,req.body)));
 driver.post('/top-ups/:id/mock-confirm',limit,async(req,res)=>result(res,await finance.confirmMock(res.locals.identity.user.id,false,String(req.params.id))));
 driver.post('/withdrawals',limit,async(req,res)=>result(res.status(201),await finance.createWithdrawal(res.locals.identity.user.id,req.body)));
 for(const kind of ['top-ups','withdrawals'] as const)driver.get(`/${kind}`,async(req,res)=>result(res,await finance.requests(kind,res.locals.identity.user.id,false,paginationSchema.parse(req.query))));
 admin.use(authenticate,requireRole('ADMIN'));
 admin.param('userId',(_req,_res,next,value)=>{z.uuid().parse(value);next();});
 admin.get('/summary',async(_req,res)=>result(res,await finance.dashboard()));
 admin.get('/drivers',async(req,res)=>result(res,await finance.drivers(paginationSchema.extend({search:z.string().trim().max(100).optional()}).parse(req.query))));
 admin.get('/drivers/:userId/wallet',async(req,res)=>result(res,await finance.overview(String(req.params.userId))));
 admin.get('/drivers/:userId/transactions',async(req,res)=>result(res,await finance.transactions(String(req.params.userId),paginationSchema.parse(req.query))));
 admin.post('/drivers/:userId/adjustments',limit,async(req,res)=>result(res,await finance.adjustment(res.locals.identity.user.id,String(req.params.userId),req.body)));
 admin.post('/drivers/:userId/bank-deposits',limit,async(req,res)=>result(res,await finance.bankDeposit(res.locals.identity.user.id,String(req.params.userId),req.body)));
 admin.post('/drivers/:userId/credits/:entryId/correct',limit,async(req,res)=>result(res,await finance.correctCredit(res.locals.identity.user.id,String(req.params.userId),String(req.params.entryId),req.body)));
 admin.post('/drivers/:userId/commission',limit,async(req,res)=>result(res,await finance.updateDriverRate(res.locals.identity.user.id,String(req.params.userId),req.body)));
 admin.get('/settings',async(_req,res)=>result(res,await finance.settings()));
 admin.post('/settings',limit,async(req,res)=>result(res,await finance.updateSettings(res.locals.identity.user.id,req.body)));
 admin.get('/commission-history',async(req,res)=>result(res,await finance.rateHistory(paginationSchema.extend({driverId:z.uuid().optional()}).parse(req.query))));
 for(const kind of ['top-ups','withdrawals'] as const){
  admin.get(`/${kind}`,async(req,res)=>result(res,await finance.requests(kind,res.locals.identity.user.id,true,listQuery.parse(req.query))));
  admin.post(`/${kind}/:id/review`,limit,async(req,res)=>result(res,await (kind==='top-ups'?finance.reviewTopUp(res.locals.identity.user.id,String(req.params.id),req.body):finance.reviewWithdrawal(res.locals.identity.user.id,String(req.params.id),req.body))));
 }
 router.use('/driver/wallet',driver);router.use('/admin/finance',admin);return router;
}
