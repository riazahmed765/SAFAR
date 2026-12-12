import { randomInt, randomUUID } from 'node:crypto';
import type { z } from 'zod';
import type { PublicUser, requestOtpSchema } from '@safar/shared';
import type { User } from './generated/prisma/client.js';
import type { Config } from './config.js';
import type { Database } from './db.js';
import type { RateLimiter } from './rate-limit.js';
import type { OtpProvider } from './otp-provider.js';
import { AppError, invalidOtp, unauthorized } from './errors.js';
import { equalHash, hashPrivate, hashToken, newRefreshToken, otpDigest, signAccess, verifyAccess } from './security.js';
import {SupabaseAdminProvider,type AdminIdentityProvider,type AdminProof} from './supabase-admin.js';
import {seal,unseal} from './encryption.js';
import type {AuthSession} from './generated/prisma/client.js';
import {verifyMember} from './member-identity.js';

export function publicUser(user: User): PublicUser {
  return { id: user.id, phone: user.phone,contactPhone:user.contactPhone,email:user.email, fullName: user.fullName, roles: user.roles, status: user.status, locale: user.locale === 'ur' ? 'ur' : 'en', onboardingRequired: !user.fullName };
}

export class AuthService {
  constructor(readonly db: Database, readonly config: Config, readonly limiter: RateLimiter, readonly provider: OtpProvider,readonly adminProvider:AdminIdentityProvider=new SupabaseAdminProvider(config)) {}
  private requiresAdminProvider(user:User){return Boolean(this.config.SUPABASE_URL&&this.config.SUPABASE_PUBLISHABLE_KEY&&user.roles.includes('ADMIN'));}

  private async adminLoginLimit(ip:string,email?:string){await this.limiter.take(`admin-login-ip:${hashPrivate(this.config,ip)}`,10,600);if(email)await this.limiter.take(`admin-login-email:${hashPrivate(this.config,email.toLowerCase())}`,5,600);}
  async adminPassword(email:string,password:string,ip:string){await this.adminLoginLimit(ip,email);return this.adminSession(await this.adminProvider.password(email,password));}
  async exchangeSupabase(accessToken:string,ip:string){await this.adminLoginLimit(ip);return this.adminSession(await this.adminProvider.verify(accessToken));}
  async linkMember(userId:string,accessToken:string){
    const proof=await verifyMember(this.config,accessToken);
    return this.db.$transaction(async tx=>{
      await tx.$queryRaw`SELECT id FROM users WHERE id=${userId}::uuid FOR UPDATE`;
      const user=await tx.user.findUniqueOrThrow({where:{id:userId}});
      if(user.roles.includes('ADMIN'))throw new AppError(403,'ADMIN_REQUIRED','Use the existing administrator sign-in flow.');
      if(user.supabaseUserId&&user.supabaseUserId!==proof.id||user.email&&user.email!==proof.email)throw new AppError(409,'IDENTITY_CONFLICT','This phone account is already linked to another email.');
      const owner=await tx.user.findFirst({where:{OR:[{supabaseUserId:proof.id},{email:proof.email}]}});
      if(owner&&owner.id!==userId)throw new AppError(409,'IDENTITY_CONFLICT','This email already belongs to another account. Sign in with its linked phone.');
      await tx.user.update({where:{id:userId},data:{email:proof.email,supabaseUserId:proof.id}});
      await tx.auditLog.create({data:{actorId:userId,action:'MEMBER_EMAIL_LINKED',entityType:'User',entityId:userId,metadata:{supabaseUserId:proof.id}}});return {linked:true,email:proof.email};
    });
  }
  async exchangeMember(accessToken:string,client:'WEB'|'NATIVE',ip:string){
    await this.limiter.take(`member-exchange:${hashPrivate(this.config,ip)}`,30,60);
    const proof=await verifyMember(this.config,accessToken),user=await this.db.user.findUnique({where:{supabaseUserId:proof.id}});
    if(!user)throw new AppError(409,'PHONE_LINK_REQUIRED','Verify your phone once to link this email account to its wallet.');
    if(user.status!=='ACTIVE'||user.email!==proof.email||user.roles.includes('ADMIN'))throw unauthorized();
    const result=await this.db.$transaction(async tx=>{
      const id=randomUUID();const session=await tx.authSession.create({data:{id,userId:user.id,clientType:client,expiresAt:proof.expiresAt,providerAccessEncrypted:seal(this.config.DATA_ENCRYPTION_KEY,accessToken,`supabase-access:${id}`)}}),refreshToken=newRefreshToken();
      await tx.refreshToken.create({data:{sessionId:session.id,tokenHash:hashToken(refreshToken),expiresAt:proof.expiresAt}});return {user,session,refreshToken};
    });return this.tokens(result);
  }
  async memberStatus(accessToken:string,input:{fullName?:string;contactPhone?:string}={}){
    const proof=await verifyMember(this.config,accessToken);
    let user=await this.db.user.findUnique({where:{supabaseUserId:proof.id},include:{driver:{select:{status:true,rejectionReason:true,serviceCity:true,serviceAreas:true,vehicle:true}}}});
    if(!user)return {user:null,driver:null,statusReason:null};
    if(user.email!==proof.email||user.roles.includes('ADMIN'))throw unauthorized();
    // Contact edits are separate from the OTP-verified identity phone. Never
    // merge wallets or mark a contact number as verified from editable metadata.
    const fullName=proof.contactName||proof.displayName||input.fullName?.trim()||null;
    const contactPhone=proof.contactPhone||input.contactPhone||null;
    if(user.status==='ACTIVE'&&(fullName&&fullName!==user.fullName||contactPhone&&contactPhone!==user.contactPhone)){
      user=await this.db.user.update({where:{id:user.id},data:{...(fullName?{fullName}:{}),...(contactPhone?{contactPhone}:{})},include:{driver:{select:{status:true,rejectionReason:true,serviceCity:true,serviceAreas:true,vehicle:true}}}});
    }
    const latest=await this.db.auditLog.findFirst({where:{entityType:'User',entityId:user.id,action:'ACCOUNT_STATUS_CHANGED'},orderBy:{createdAt:'desc'},select:{metadata:true}});
    const statusReason=latest?.metadata&&typeof latest.metadata==='object'&&!Array.isArray(latest.metadata)&&typeof latest.metadata.reason==='string'?latest.metadata.reason:null;
    return {user:publicUser(user),driver:user.driver,statusReason};
  }
  private async adminSession(proof:AdminProof){
    const result=await this.db.$transaction(async tx=>{
      let user=await tx.user.findUnique({where:{supabaseUserId:proof.id}});
      if(!user&&proof.email===this.config.LEGACY_ADMIN_LINK_EMAIL.toLowerCase()){
        const target=await tx.user.findUnique({where:{phone:this.config.LEGACY_ADMIN_LINK_TARGET_PHONE}});
        if(target){
          await tx.$queryRaw`SELECT id FROM users WHERE id=${target.id}::uuid FOR UPDATE`;
          const current=await tx.user.findUniqueOrThrow({where:{id:target.id}});
          if(!current.roles.includes('ADMIN')||current.status!=='ACTIVE'||current.supabaseUserId&&current.supabaseUserId!==proof.id||current.email&&current.email!==proof.email)throw new AppError(409,'IDENTITY_CONFLICT','This existing admin account needs an operator identity review.');
          if(!current.supabaseUserId){
            await tx.authSession.updateMany({where:{userId:current.id,revokedAt:null},data:{revokedAt:new Date()}});
            if(current.phone)await tx.otpChallenge.updateMany({where:{phone:current.phone,consumedAt:null,invalidatedAt:null},data:{invalidatedAt:new Date()}});
            const demoPhone=current.phone==='+923000000001';
            user=await tx.user.update({where:{id:current.id},data:{supabaseUserId:proof.id,email:proof.email,fullName:proof.fullName||current.fullName,...(demoPhone?{phone:null,phoneVerifiedAt:null}:{})}});
            await tx.auditLog.create({data:{actorId:user.id,action:'ADMIN_IDENTITY_LINKED',entityType:'User',entityId:user.id,metadata:{supabaseUserId:proof.id,oldDemoSessionsRevoked:true}}});
          }else user=current;
        }
      }
      if(!user)user=await tx.user.findUnique({where:{supabaseUserId:proof.id}});
      if(!user){
        if(await tx.user.findUnique({where:{email:proof.email}}))throw new AppError(409,'IDENTITY_CONFLICT','The email already belongs to another identity.');
        user=await tx.user.create({data:{email:proof.email,supabaseUserId:proof.id,fullName:proof.fullName,roles:['ADMIN']}});
      }
      if(user.status!=='ACTIVE')throw unauthorized();
      if(!user.roles.includes('ADMIN'))user=await tx.user.update({where:{id:user.id},data:{roles:{push:'ADMIN'}}});
      const now=new Date(),expiresAt=proof.refreshToken?new Date(now.getTime()+this.config.REFRESH_TOKEN_TTL_DAYS*86400000):proof.expiresAt;
      const sessionId=randomUUID();
      const session=await tx.authSession.create({data:{id:sessionId,userId:user.id,clientType:'ADMIN_WEB',expiresAt,providerExpiresAt:proof.expiresAt,providerAccessEncrypted:seal(this.config.DATA_ENCRYPTION_KEY,proof.accessToken,`supabase-access:${sessionId}`),...(proof.refreshToken?{providerRefreshEncrypted:seal(this.config.DATA_ENCRYPTION_KEY,proof.refreshToken,`supabase-refresh:${sessionId}`)}:{})}});
      const refreshToken=newRefreshToken();await tx.refreshToken.create({data:{sessionId,tokenHash:hashToken(refreshToken),expiresAt}});
      await tx.auditLog.create({data:{actorId:user.id,action:'AUTH_SUPABASE_ADMIN_LOGIN',entityType:'AuthSession',entityId:sessionId,metadata:{provider:'supabase'}}});
      return {user,session,refreshToken};
    });return this.tokens(result);
  }
  private async providerProof(session:AuthSession,user:User,allowRefresh=false){
    if(!session.providerAccessEncrypted)throw unauthorized();
    let proof:AdminProof;
    try{proof=await this.adminProvider.verify(unseal<string>(this.config.DATA_ENCRYPTION_KEY,session.providerAccessEncrypted,`supabase-access:${session.id}`));}
    catch(error){if(allowRefresh&&session.providerRefreshEncrypted&&error instanceof AppError&&error.status===401)proof=await this.adminProvider.refresh(unseal<string>(this.config.DATA_ENCRYPTION_KEY,session.providerRefreshEncrypted,`supabase-refresh:${session.id}`));else throw error;}
    if(proof.id!==user.supabaseUserId||proof.email!==user.email)throw unauthorized();return proof;
  }
  private async memberProof(session:AuthSession,user:User){
    const proof=await verifyMember(this.config,unseal<string>(this.config.DATA_ENCRYPTION_KEY,session.providerAccessEncrypted!,`supabase-access:${session.id}`));
    if(proof.id!==user.supabaseUserId||proof.email!==user.email)throw unauthorized();
  }

  async requestOtp(input: z.infer<typeof requestOtpSchema>, ip: string) {
    const phone = input.phone!;
    const phoneKey = hashPrivate(this.config, phone);
    const ipKey = hashPrivate(this.config, ip);
    await this.limiter.take(`otp-ip:${ipKey}`, this.config.OTP_IP_HOURLY_LIMIT, 3600);
    await this.limiter.take(`otp-phone:${phoneKey}`, this.config.OTP_PHONE_HOURLY_LIMIT, 3600);
    await this.limiter.take(`otp-cooldown:${phoneKey}`, 1, this.config.OTP_RESEND_SECONDS);
    const user = await this.db.user.findUnique({ where: { phone } });
    const eligible = (!user||user.status === 'ACTIVE') && !(user&&this.requiresAdminProvider(user)) && (input.role !== 'ADMIN' || user?.roles.includes('ADMIN') === true);
    const id = randomUUID();
    const code = randomInt(0, 1000000).toString().padStart(6, '0');
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      await tx.otpChallenge.updateMany({ where: { phone, consumedAt: null, invalidatedAt: null }, data: { invalidatedAt: now } });
      await tx.otpChallenge.create({ data: { id, phone, requestedRole: input.role, clientType: input.client, locale: input.locale, eligible,
        codeHash: otpDigest(this.config, id, phone, code), expiresAt: new Date(now.getTime() + this.config.OTP_TTL_SECONDS * 1000) } });
    });
    if (eligible) {
      try { await this.provider.send(phone, code); }
      catch {
        await this.db.otpChallenge.update({ where: { id }, data: { invalidatedAt: new Date() } });
        throw new AppError(503, 'SMS_UNAVAILABLE', 'The verification message could not be sent. Please try again later.');
      }
    }
    const demoCodeAllowed = this.config.DEMO_MODE && this.config.demoPhoneAllowlist.includes(phone);
    return { challengeId: id, expiresIn: this.config.OTP_TTL_SECONDS, resendAfter: this.config.OTP_RESEND_SECONDS,
      ...(eligible && this.config.OTP_PROVIDER === 'mock' && (this.config.NODE_ENV !== 'production' || demoCodeAllowed) ? { developmentCode: code } : {}) };
  }

  async verifyOtp(id: string, code: string, ip: string) {
    await this.limiter.take(`verify-ip:${hashPrivate(this.config, ip)}`, 40, 300);
    const result = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM otp_challenges WHERE id = ${id}::uuid FOR UPDATE`;
      const challenge = await tx.otpChallenge.findUnique({ where: { id } });
      const now = new Date();
      if (!challenge || challenge.consumedAt || challenge.invalidatedAt || challenge.expiresAt <= now || challenge.attempts >= this.config.OTP_MAX_ATTEMPTS) return null;
      if (!challenge.eligible || !equalHash(challenge.codeHash, otpDigest(this.config, id, challenge.phone, code))) {
        await tx.otpChallenge.update({ where: { id }, data: { attempts: { increment: 1 }, ...(challenge.attempts + 1 >= this.config.OTP_MAX_ATTEMPTS ? { invalidatedAt: now } : {}) } });
        return null; // Return, rather than throw: persist the failed attempt before returning 400.
      }
      await tx.otpChallenge.update({ where: { id }, data: { consumedAt: now, attempts: { increment: 1 } } });
      let user = await tx.user.findUnique({ where: { phone: challenge.phone } });
      if (user&&user.status !== 'ACTIVE' || user&&this.requiresAdminProvider(user) || (challenge.requestedRole === 'ADMIN' && !user?.roles.includes('ADMIN'))) return null;
      if (!user) {
        user = await tx.user.create({ data: { phone: challenge.phone, roles: [challenge.requestedRole], phoneVerifiedAt: now, locale: challenge.locale } });
      } else if (challenge.requestedRole !== 'ADMIN' && !user.roles.includes(challenge.requestedRole)) {
        user = await tx.user.update({ where: { id: user.id }, data: { roles: { push: challenge.requestedRole } } });
      }
      if (user.roles.includes('DRIVER')) await tx.driverProfile.upsert({ where: { userId: user.id }, create: { userId: user.id }, update: {} });
      const expiresAt = new Date(now.getTime() + this.config.REFRESH_TOKEN_TTL_DAYS * 86400000);
      const session = await tx.authSession.create({ data: { userId: user.id, clientType: challenge.clientType, expiresAt } });
      const refreshToken = newRefreshToken();
      await tx.refreshToken.create({ data: { sessionId: session.id, tokenHash: hashToken(refreshToken), expiresAt } });
      await tx.auditLog.create({ data: { actorId: user.id, action: 'AUTH_LOGIN', entityType: 'AuthSession', entityId: session.id, metadata: { client: challenge.clientType } } });
      return { user, session, refreshToken };
    });
    if (!result) throw invalidOtp();
    return this.tokens(result);
  }

  async refresh(token: string, source: 'WEB' | 'ADMIN_WEB' | 'NATIVE') {
    const tokenHash = hashToken(token);
    const result = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM refresh_tokens WHERE "tokenHash" = ${tokenHash} FOR UPDATE`;
      const stored = await tx.refreshToken.findUnique({ where: { tokenHash }, include: { session: { include: { user: true } } } });
      const now = new Date();
      if (!stored || stored.session.clientType !== source) return null;
      const { session } = stored;
      if (stored.consumedAt) {
        await tx.authSession.update({ where: { id: session.id }, data: { revokedAt: now,providerAccessEncrypted:null,providerRefreshEncrypted:null } });
        await tx.auditLog.create({ data: { actorId: session.userId, action: 'AUTH_REFRESH_REPLAY', entityType: 'AuthSession', entityId: session.id, metadata: {} } });
        return null; // Commit revocation even though the response is unauthorized.
      }
      if (session.revokedAt || session.expiresAt <= now || stored.expiresAt <= now || session.user.status !== 'ACTIVE') return null;
      if(this.requiresAdminProvider(session.user)&&!session.user.supabaseUserId){await tx.authSession.update({where:{id:session.id},data:{revokedAt:now}});return null;}
      if(session.user.supabaseUserId&&session.user.roles.includes('ADMIN')){
        try{const proof=await this.providerProof(session,session.user,true);await tx.authSession.update({where:{id:session.id},data:{providerAccessEncrypted:seal(this.config.DATA_ENCRYPTION_KEY,proof.accessToken,`supabase-access:${session.id}`),providerExpiresAt:proof.expiresAt,...(proof.refreshToken?{providerRefreshEncrypted:seal(this.config.DATA_ENCRYPTION_KEY,proof.refreshToken,`supabase-refresh:${session.id}`)}:{})}});}
        catch(error){if(error instanceof AppError&&error.status===503)throw error;await tx.authSession.update({where:{id:session.id},data:{revokedAt:now,providerAccessEncrypted:null,providerRefreshEncrypted:null}});return null;}
      }
      if(!session.user.roles.includes('ADMIN')&&session.providerAccessEncrypted)await this.memberProof(session,session.user);
      const refreshToken = newRefreshToken();
      await tx.refreshToken.update({ where: { id: stored.id }, data: { consumedAt: now } });
      await tx.refreshToken.create({ data: { sessionId: session.id, tokenHash: hashToken(refreshToken), expiresAt: session.expiresAt } });
      await tx.authSession.update({ where: { id: session.id }, data: { lastUsedAt: now } });
      return { user: session.user, session, refreshToken };
    },{timeout:30000});
    if (!result) throw unauthorized();
    return this.tokens(result);
  }

  async authenticate(token: string) {
    const claims = await verifyAccess(this.config, token);
    const session = await this.db.authSession.findUnique({ where: { id: claims.sessionId }, include: { user: true } });
    if (!session || session.userId !== claims.userId || session.revokedAt || session.expiresAt <= new Date() || session.user.status !== 'ACTIVE') throw unauthorized();
    if(this.requiresAdminProvider(session.user)&&!session.user.supabaseUserId)throw unauthorized();
    if(session.user.supabaseUserId&&session.user.roles.includes('ADMIN'))await this.providerProof(session,session.user);
    else if(session.providerAccessEncrypted)await this.memberProof(session,session.user);
    return { user: session.user, session, expiresAt: claims.expiresAt };
  }

  async logout(token: string | undefined, source: 'WEB' | 'ADMIN_WEB' | 'NATIVE') {
    if (!token) return;
    const stored = await this.db.refreshToken.findUnique({ where: { tokenHash: hashToken(token) }, include: { session: true } });
    if (!stored || stored.session.clientType !== source || stored.session.revokedAt) return;
    await this.db.$transaction([
      this.db.authSession.update({ where: { id: stored.sessionId }, data: { revokedAt: new Date(),providerAccessEncrypted:null,providerRefreshEncrypted:null } }),
      this.db.auditLog.create({ data: { actorId: stored.session.userId, action: 'AUTH_LOGOUT', entityType: 'AuthSession', entityId: stored.sessionId, metadata: {} } }),
    ]);
  }

  async logoutAll(userId: string) {
    await this.db.$transaction([
      this.db.authSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date(),providerAccessEncrypted:null,providerRefreshEncrypted:null } }),
      this.db.auditLog.create({ data: { actorId: userId, action: 'AUTH_LOGOUT_ALL', entityType: 'User', entityId: userId, metadata: {} } }),
    ]);
  }

  private async tokens(result: { user: User; session: { id: string; clientType: 'WEB' | 'ADMIN_WEB' | 'NATIVE'; expiresAt: Date }; refreshToken: string }) {
    return { accessToken: await signAccess(this.config, result.user.id, result.session.id), expiresIn: this.config.ACCESS_TOKEN_TTL_SECONDS,
      user: publicUser(result.user), refreshToken: result.refreshToken, clientType: result.session.clientType, refreshExpiresAt: result.session.expiresAt };
  }
}
