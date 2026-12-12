import {Router,type RequestHandler} from 'express';
import {z} from 'zod';
import {moneyPaiseSchema,paginationSchema} from '@safar/shared';
import type {RegistrationService} from './registration-service.js';
import {notifyWallet} from './wallet-notifications.js';
import {FinanceService,jsonMoney} from './finance-service.js';
import {AppError} from './errors.js';
const createSchema=z.object({pickupLabel:z.string().trim().min(2).max(200),dropoffLabel:z.string().trim().min(2).max(200),pickupLatitude:z.number().min(-90).max(90),pickupLongitude:z.number().min(-180).max(180),dropoffLatitude:z.number().min(-90).max(90),dropoffLongitude:z.number().min(-180).max(180),category:z.enum(['BIKE','MINI','CAR_AC','CARGO','RENT_A_CAR']),farePaise:moneyPaiseSchema}).strict();
const active=['SEARCHING','ACCEPTED','ARRIVED','STARTED'] as const;
const conflict=(message:string):never=>{throw new AppError(409,'RIDE_STATE',message);};
function nearby(a:{latitude:number;longitude:number},b:{pickupLatitude:number;pickupLongitude:number}){const rad=Math.PI/180,dlat=(b.pickupLatitude-a.latitude)*rad,dlon=(b.pickupLongitude-a.longitude)*rad;return 12742000*Math.asin(Math.sqrt(Math.sin(dlat/2)**2+Math.cos(a.latitude*rad)*Math.cos(b.pickupLatitude*rad)*Math.sin(dlon/2)**2))<=5000;}
export function rideRouter(finance:FinanceService,authenticate:RequestHandler,registration?:RegistrationService){
 const router=Router(),db=finance.db;
 router.use(authenticate);
 router.get('/',async(req,res)=>{
  const user=res.locals.identity.user;
  const query=paginationSchema.parse(req.query),own={OR:[{passengerId:user.id},{driverId:user.id}]};
  const cursor=query.cursor?await db.ride.findFirst({where:{id:query.cursor,...own}}):null;
  if(query.cursor&&!cursor)throw new AppError(404,'NOT_FOUND','Ride page not found.');
  const rows=await db.ride.findMany({where:{AND:[own,...(cursor?[{OR:[{createdAt:{lt:cursor.createdAt}},{createdAt:cursor.createdAt,id:{lt:cursor.id}}]}]:[])]},include:{ratings:{where:{authorId:user.id},select:{score:true,comment:true}}},orderBy:[{createdAt:'desc'},{id:'desc'}],take:query.limit+1});
  res.json(jsonMoney({items:rows.slice(0,query.limit),nextCursor:rows.length>query.limit?rows[query.limit-1].id:null}));
 });
 router.get('/:id/driver',async(req,res)=>{
  const id=z.uuid().parse(req.params.id),user=res.locals.identity.user;
  const ride=await db.ride.findFirst({where:{id,passengerId:user.id,driverId:{not:null},status:{in:['ACCEPTED','ARRIVED','STARTED','COMPLETED']}}});
  if(!ride?.driverId)throw new AppError(404,'NOT_FOUND','Driver details become available after acceptance.');
  const driver=await db.user.findUniqueOrThrow({where:{id:ride.driverId},select:{fullName:true,phone:true,profilePhotoId:true,driver:{select:{status:true,vehicle:{select:{category:true,make:true,model:true,color:true,plateNumber:true}}}}}});
  const rating=await db.rating.aggregate({where:{recipientId:ride.driverId},_avg:{score:true},_count:true});
  const photo=driver.profilePhotoId&&registration?await registration.image(user.id,true,driver.profilePhotoId).catch(()=>null):null;
  res.json({name:driver.fullName,phone:driver.phone,verification:driver.driver?.status,vehicle:driver.driver?.vehicle,photo:photo?.dataUri??null,rating:rating._avg.score,ratingCount:rating._count});
 });
 router.post('/:id/rating',async(req,res)=>{
  const id=z.uuid().parse(req.params.id),user=res.locals.identity.user,input=z.object({score:z.number().int().min(1).max(5),comment:z.string().trim().max(1000).optional()}).strict().parse(req.body);
  const result=await db.$transaction(async tx=>{
   await tx.$queryRaw`SELECT id FROM rides WHERE id=${id}::uuid FOR UPDATE`;
   const ride=await tx.ride.findFirst({where:{id,passengerId:user.id,status:'COMPLETED',driverId:{not:null}}});
   if(!ride?.driverId)throw new AppError(403,'FORBIDDEN','You can rate only your own completed ride.');
   const prior=await tx.rating.findUnique({where:{rideId_authorId:{rideId:id,authorId:user.id}}});
   if(prior){if(prior.score===input.score&&(prior.comment||'')===(input.comment||''))return prior;conflict('This ride has already been rated.');}
   const rating=await tx.rating.create({data:{rideId:id,authorId:user.id,recipientId:ride.driverId,...input}});
   const wallet=await tx.wallet.upsert({where:{userId:ride.driverId},create:{userId:ride.driverId},update:{}});
   await notifyWallet(tx,{walletId:wallet.id,eventKey:`rating:${rating.id}`,kind:'RIDE_RATED',title:'New passenger rating',message:`A passenger rated your completed ride ${input.score}/5.${input.comment?` ${input.comment}`:''}`});return rating;
  });res.json(result);
 });
 router.post('/',async(req,res)=>{
  const user=res.locals.identity.user;if(!user.roles.includes('PASSENGER')||!user.fullName)throw new AppError(403,'REGISTRATION_REQUIRED','Complete passenger registration first.');
  const input=createSchema.parse(req.body);
  const ride=await db.$transaction(async tx=>{
   await tx.$queryRaw`SELECT id FROM users WHERE id=${user.id}::uuid FOR UPDATE`;
   if(await tx.ride.count({where:{passengerId:user.id,status:{in:[...active]}}}))conflict('You already have an active ride.');
   const {farePaise,...route}=input;
   return tx.ride.create({data:{...route,passengerId:user.id,offeredFarePaise:BigInt(farePaise),suggestedFarePaise:BigInt(farePaise),distanceMeters:0,durationSeconds:0,paymentMethod:'CASH'}});
  });res.status(201).json(jsonMoney(ride));
 });
 router.get('/available',async(_req,res)=>{
  const user=res.locals.identity.user;if(!user.roles.includes('DRIVER'))throw new AppError(403,'FORBIDDEN','Driver access required.');
  await finance.assertOnlineEligible(user.id);
  const d=await db.driverProfile.findUniqueOrThrow({where:{userId:user.id},include:{vehicle:true,presence:true}});
  // Pickup requests are private to verified drivers and their registered vehicle category.
  if(!d.vehicle||!d.presence?.isOnline||d.presence.lastSeenAt.getTime()<Date.now()-90000||d.presence.latitude===null||d.presence.longitude===null)return res.json({items:[]});
  const position={latitude:d.presence.latitude,longitude:d.presence.longitude};
  res.json(jsonMoney({items:(await db.ride.findMany({where:{status:'SEARCHING',category:d.vehicle.category,passengerId:{not:user.id},pickupLatitude:{gte:position.latitude-0.05,lte:position.latitude+0.05}},orderBy:{createdAt:'desc'},take:100})).filter(r=>nearby(position,r)).slice(0,20)}));
 });
 router.post('/presence',async(req,res)=>{
  const user=res.locals.identity.user;if(!user.roles.includes('DRIVER'))throw new AppError(403,'FORBIDDEN','Driver access required.');
  const input=z.object({isOnline:z.boolean(),latitude:z.number().min(-90).max(90),longitude:z.number().min(-180).max(180)}).strict().parse(req.body);
  if(input.isOnline)await finance.assertOnlineEligible(user.id);
  const d=await db.driverProfile.findUniqueOrThrow({where:{userId:user.id}});
  await db.driverPresence.upsert({where:{driverId:d.id},create:{driverId:d.id,...input},update:{...input,lastSeenAt:new Date()}});res.json({saved:true});
 });
 router.post('/:id/:action',async(req,res)=>{
  const id=z.uuid().parse(req.params.id),action=z.enum(['accept','arrive','start','complete','cancel']).parse(req.params.action),user=res.locals.identity.user;
  if(action!=='cancel'&&!user.roles.includes('DRIVER'))throw new AppError(403,'FORBIDDEN','Driver access required.');
  if(action==='complete'){res.json(jsonMoney(await finance.settleCompletedRide(id,user.id)));return;}
  if(action==='accept')await finance.assertOnlineEligible(user.id);
  const policy=action==='accept'?await finance.policy():null;
  const result=await db.$transaction(async tx=>{
   let changed=false;
   const mutate=async()=>{
   await tx.$queryRaw`SELECT id FROM users WHERE id=${user.id}::uuid FOR UPDATE`;
   await tx.$queryRaw`SELECT id FROM rides WHERE id=${id}::uuid FOR UPDATE`;
   const ride=await tx.ride.findUnique({where:{id}});if(!ride)throw new AppError(404,'NOT_FOUND','Ride not found.');
   if(action==='accept'){
    const d=await tx.driverProfile.findUniqueOrThrow({where:{userId:user.id},include:{vehicle:true,presence:true}});
    if(ride.driverId===user.id&&['ACCEPTED','ARRIVED','STARTED'].includes(ride.status))return ride;
    if(ride.status!=='SEARCHING'||ride.passengerId===user.id)conflict('This ride is no longer available.');
    if(d.status!=='VERIFIED'||d.vehicle?.category!==ride.category)throw new AppError(403,'DRIVER_NOT_ELIGIBLE','Verification and matching vehicle required.');
    if(!d.presence?.isOnline||d.presence.lastSeenAt.getTime()<Date.now()-90000||d.presence.latitude===null||d.presence.longitude===null||!nearby({latitude:d.presence.latitude,longitude:d.presence.longitude},ride))conflict('Go online near the pickup to accept this ride.');
    const w=await tx.wallet.findUniqueOrThrow({where:{userId:user.id}});
    await tx.$queryRaw`SELECT id FROM wallets WHERE id=${w.id}::uuid FOR UPDATE`;
    const balance=await tx.wallet.findUniqueOrThrow({where:{id:w.id}}),reserved=await tx.withdrawal.aggregate({where:{walletId:w.id,status:{in:['PENDING','PROCESSING']}},_sum:{amountPaise:true}});
    if(balance.balancePaise-(reserved._sum.amountPaise??0n)<policy!.minimumDriverBalancePaise)conflict('Recharge your wallet before accepting a ride.');
    if(await tx.ride.count({where:{driverId:user.id,status:{in:['ACCEPTED','ARRIVED','STARTED']}}}))conflict('Finish your current ride first.');
    changed=true;return tx.ride.update({where:{id},data:{driverId:user.id,status:'ACCEPTED',acceptedFarePaise:ride.offeredFarePaise,commissionRateBps:d.commissionOverrideBps??policy!.rideRateBps,acceptedAt:new Date(),version:{increment:1}}});
   }
   if(ride.driverId!==user.id&&!(action==='cancel'&&ride.passengerId===user.id))throw new AppError(403,'FORBIDDEN','This ride belongs to another account.');
   if(action==='cancel'){
    if(ride.status==='CANCELLED')return ride;
    if(!['SEARCHING','ACCEPTED','ARRIVED','STARTED'].includes(ride.status))conflict('This ride can no longer be cancelled.');
    const {reason}=z.object({reason:z.string().trim().min(3).max(500)}).parse(req.body);
    changed=true;return tx.ride.update({where:{id},data:{status:'CANCELLED',cancelledAt:new Date(),cancellationReason:reason,version:{increment:1}}});
   }
   const expected=action==='arrive'?'ACCEPTED':'ARRIVED',next=action==='arrive'?'ARRIVED':'STARTED';
   if(ride.status===next)return ride;if(ride.status!==expected)conflict(`Ride must be ${expected.toLowerCase()} first.`);
   changed=true;return tx.ride.update({where:{id},data:{status:next,...(action==='arrive'?{arrivedAt:new Date()}:{startedAt:new Date()}),version:{increment:1}}});
   };
   const ride=await mutate();
   if(changed&&['accept','arrive','start','cancel'].includes(action))for(const uid of [ride.passengerId,ride.driverId].filter((v):v is string=>!!v&&v!==user.id)){
    const wallet=await tx.wallet.upsert({where:{userId:uid},create:{userId:uid},update:{}});
    await notifyWallet(tx,{walletId:wallet.id,eventKey:`ride:${ride.id}:${action}:${uid}`,kind:'RIDE_STATUS',title:`Ride ${action==='cancel'?'cancelled':action==='accept'?'accepted':action==='arrive'?'driver arrived':'started'}`,message:`${ride.pickupLabel} → ${ride.dropoffLabel}. ${action==='cancel'?'The other participant cancelled the ride.':''}`});
   }
   return ride;
  });res.json(jsonMoney(result));
 });return router;
}
