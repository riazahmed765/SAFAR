import { z } from 'zod';

export const roles = ['PASSENGER', 'DRIVER', 'ADMIN'] as const;
export type Role = typeof roles[number];
export type Locale = 'en' | 'ur';

export function normalizePakistanPhone(input: string): string | null {
  if (!/^\+?[0-9\s()-]+$/.test(input.trim())) return null;
  let digits = input.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (/^03\d{9}$/.test(digits)) digits = `92${digits.slice(1)}`;
  if (/^3\d{9}$/.test(digits)) digits = `92${digits}`;
  return /^923\d{9}$/.test(digits) ? `+${digits}` : null;
}

const phone = z.string().max(30).transform(normalizePakistanPhone).refine((value): value is string => value !== null, 'Enter a Pakistani mobile number, e.g. 03xx xxxxxxx.');
export const requestOtpSchema = z.object({
  phone, role: z.enum(roles), client: z.enum(['WEB', 'ADMIN_WEB', 'NATIVE']).default('WEB'), locale: z.enum(['en', 'ur']).default('en'),
}).strict();
export const verifyOtpSchema = z.object({ challengeId: z.uuid(), code: z.string().regex(/^\d{6}$/) }).strict();
export const refreshSchema = z.object({ refreshToken: z.string().min(40).max(256).optional() }).strict();
export const paginationSchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(25), cursor: z.uuid().optional() }).strict();

export type PublicUser = { id: string; phone: string|null; contactPhone?:string|null; email?:string|null; fullName: string | null; roles: Role[]; status: 'ACTIVE' | 'BLOCKED' | 'DEACTIVATED' | 'SUSPENDED'; locale: Locale; onboardingRequired: boolean };
export type AuthResult = { accessToken: string; expiresIn: number; user: PublicUser; refreshToken?: string };
export type OtpChallenge = { challengeId: string; expiresIn: number; resendAfter: number; developmentCode?: string };
export type ApiError = { error: { code: string; message: string; requestId?: string } };
export function formatPkr(paise: number, locale: Locale = 'en') {
  return new Intl.NumberFormat(locale === 'ur' ? 'ur-PK' : 'en-PK', { style: 'currency', currency: 'PKR' }).format(paise / 100);
}
export const messages = {
  en: { phone: 'Mobile number', sendOtp: 'Send verification code', verify: 'Verify and continue', code: '6-digit code', passenger: 'Passenger', driver: 'Driver', signOut: 'Sign out', welcome: 'Your next journey starts here.', verified: 'Phone verified', pending: 'Driver verification is pending', mock: 'Development mode — no SMS is sent', language: 'اردو', resend: 'Request a new code' },
  ur: { phone: 'موبائل نمبر', sendOtp: 'تصدیقی کوڈ بھیجیں', verify: 'تصدیق کرکے آگے بڑھیں', code: 'چھ ہندسوں کا کوڈ', passenger: 'مسافر', driver: 'ڈرائیور', signOut: 'لاگ آؤٹ', welcome: 'آپ کے اگلے سفر کا آغاز یہاں سے۔', verified: 'فون کی تصدیق ہوگئی', pending: 'ڈرائیور کی تصدیق زیر التوا ہے', mock: 'آزمائشی موڈ — ایس ایم ایس نہیں بھیجا جاتا', language: 'English', resend: 'نیا کوڈ حاصل کریں' },
} as const;

export interface RefreshStore { get(): Promise<string | null>; set(token: string): Promise<void>; clear(): Promise<void>; }
export function resolveApiUrl(value: string, browserHostname?: string) {
  const url = new URL(value);
  if (browserHostname && ['localhost', '127.0.0.1'].includes(url.hostname) && ['localhost', '127.0.0.1'].includes(browserHostname)) url.hostname = browserHostname;
  return url.toString().replace(/\/$/, '');
}

/** Access tokens stay in memory. A single flight prevents refresh-token replay across concurrent requests. */
export function createSessionClient(baseUrl: string, client: 'WEB' | 'ADMIN_WEB' | 'NATIVE', store?: RefreshStore) {
  if (client === 'NATIVE' && !store) throw new Error('Native authentication needs a secure refresh-token store.');
  let current: AuthResult | null = null;
  let refreshFlight: Promise<AuthResult> | null = null;
  const listeners = new Set<(user: PublicUser | null) => void>();
  function publish(result: AuthResult | null) { current = result; listeners.forEach((listener) => listener(result?.user ?? null)); }
  async function request<T>(path: string, body?: unknown, accessToken?: string, binaryType?: string): Promise<T> {
    const response = await fetch(`${baseUrl}${path}`, { method: body === undefined ? 'GET' : 'POST',
      headers: { ...(client==='ADMIN_WEB'?{'X-Safar-Client':'admin'}:{}),...(body === undefined ? {} : { 'Content-Type': binaryType || 'application/json' }), ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
      credentials: client !== 'NATIVE' ? 'include' : 'omit', body: body === undefined ? undefined : binaryType ? body as BodyInit : JSON.stringify(body),
    });
    const data = response.status === 204 ? null : await response.json();
    if (!response.ok) { const error = new Error(data?.error?.message || 'The request could not be completed.') as Error & { status: number }; error.status = response.status; throw error; }
    return data as T;
  }
  async function save(result: AuthResult) {
    if (client === 'NATIVE') {
      if (!result.refreshToken) throw new Error('The API did not return a mobile session.');
      await store!.set(result.refreshToken);
    }
    publish(result);
    return result;
  }
  async function refresh() {
    if (!refreshFlight) {
      refreshFlight = (async () => {
        try {
          const refreshToken = client === 'NATIVE' ? await store!.get() : undefined;
          if (client === 'NATIVE' && !refreshToken) throw Object.assign(new Error('Please sign in.'), { status: 401 });
          return await save(await request<AuthResult>('/v1/auth/refresh', refreshToken ? { refreshToken } : {}));
        } catch (error) {
          if ((error as { status?: number }).status === 401) { await store?.clear(); publish(null); }
          throw error;
        } finally { refreshFlight = null; }
      })();
    }
    return refreshFlight;
  }
  async function authorized<T>(path:string, body?:unknown, binaryType?:string):Promise<T> {
    let used=current?.accessToken ?? (await refresh()).accessToken;
    try { return await request<T>(path,body,used,binaryType); }
    catch(error) {
      if((error as {status?:number}).status!==401) throw error;
      if(!current || current.accessToken===used) await refresh();
      used=current!.accessToken; return request<T>(path,body,used,binaryType);
    }
  }
  return {
    async syncUser() { const result=await authorized<{user:PublicUser}>('/v1/me');if(current) publish({...current,user:result.user});return result.user; },
    post<T>(path:string,body:unknown) { return authorized<T>(path,body); },
    upload(path:string,body:Blob|ArrayBuffer,contentType:string) { return authorized<{id:string;kind:string}>(path,body,contentType); },
    subscribe(listener: (user: PublicUser | null) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    async restore() { try { return await refresh(); } catch (error) { if ((error as { status?: number }).status === 401) return null; throw error; } },
    requestOtp(phone: string, role: Role, locale: Locale) { return request<OtpChallenge>('/v1/auth/otp/request', { phone, role, locale, client }); },
    async verify(challengeId: string, code: string) { return save(await request<AuthResult>('/v1/auth/otp/verify', { challengeId, code })); },
    async adminPassword(email:string,password:string){return save(await request<AuthResult>('/v1/auth/admin/password',{email,password}));},
    async exchangeMember(accessToken:string){return save(await request<AuthResult>('/v1/auth/member/exchange',{accessToken,client:client==='NATIVE'?'NATIVE':'WEB'}));},
    memberStatus<T>(accessToken:string,profile?:{fullName?:string;contactPhone?:string}){return request<T>('/v1/auth/member/status',{accessToken,...profile});},
    async get<T>(path: string): Promise<T> {
      let used = current?.accessToken ?? (await refresh()).accessToken;
      try { return await request<T>(path, undefined, used); }
      catch (error) {
        if ((error as { status?: number }).status !== 401) throw error;
        if (!current || current.accessToken === used) await refresh();
        used = current!.accessToken;
        return request<T>(path, undefined, used);
      }
    },
    async logout() {
      try {
        if (refreshFlight) await refreshFlight;
        const refreshToken = client === 'NATIVE' ? await store!.get() : undefined;
        await request('/v1/auth/logout', refreshToken ? { refreshToken } : {});
      } finally { await store?.clear(); publish(null); }
    },
  };
}

export const documentKinds = ['PROFILE_PHOTO','CNIC_FRONT','CNIC_BACK','DRIVING_LICENSE','VEHICLE_PHOTO','VEHICLE_REGISTRATION'] as const;
export type UploadKind = typeof documentKinds[number];
export const vehicleSchema = z.object({ category: z.enum(['BIKE','MINI','CAR_AC','CARGO','RENT_A_CAR']), make:z.string().trim().min(1).max(60), model:z.string().trim().min(1).max(60), color:z.string().trim().min(1).max(40), plateNumber:z.string().trim().min(2).max(30).transform(v=>v.toUpperCase()) }).strict();
export const profileFieldsSchema = z.object({ fullName:z.string().trim().min(2).max(100), phone:z.string().regex(/^\+923\d{9}$/), profilePhotoId:z.uuid(), cnic:z.string().regex(/^\d{13}$/, 'Enter 13 CNIC digits.'), license:z.string().trim().min(3).max(60), serviceCity:z.string().trim().min(2).max(100), serviceAreas:z.array(z.string().trim().min(1).max(80)).min(1).max(20), vehicle:vehicleSchema,
  documents:z.object({ CNIC_FRONT:z.uuid(),CNIC_BACK:z.uuid(),DRIVING_LICENSE:z.uuid(),VEHICLE_PHOTO:z.uuid(),VEHICLE_REGISTRATION:z.uuid() }).strict(),
}).strict();
export const driverApplicationSchema = profileFieldsSchema.omit({phone:true});
export const passengerRegistrationSchema = profileFieldsSchema.pick({fullName:true,profilePhotoId:true}).partial({profilePhotoId:true});
export const profileChangeSchema = z.object({ changes:profileFieldsSchema.partial().refine(v=>Object.keys(v).length>0, 'Choose at least one field.'), phoneProof:z.object({challengeId:z.uuid(),code:z.string().regex(/^\d{6}$/)}).strict().optional() }).strict();
export type ProfileValues = z.infer<typeof profileFieldsSchema>;
export type DriverApplication = z.infer<typeof driverApplicationSchema>;
export type SessionClient = ReturnType<typeof createSessionClient>;
export type DocumentInfo = {id:string;kind:UploadKind};
export type ProfileRequestView = {user?:{fullName:string|null;phone:string|null};reviewer?:{fullName:string|null}|null;id:string;userId:string;status:string;fields:string[];oldValues:Partial<ProfileValues>;newValues:Partial<ProfileValues>;reviewNote:string|null;reviewedAt:string|null;createdAt:string;reviewedById:string|null};
export type RegistrationView = { user:{id:string;phone:string|null;fullName:string|null;profilePhotoId:string|null};driver:null|{id:string;status:string;submittedAt:string|null;rejectedAt:string|null;canReapplyAt:string|null;rejectionReason:string|null;cnic:string;license:string;serviceCity:string|null;serviceAreas:string[];vehicle:ProfileValues['vehicle']|null;documents:DocumentInfo[]};serverTime:string };
export function reapplySeconds(canReapplyAt:string|null, serverNow:number) { return canReapplyAt ? Math.max(0,Math.ceil((Date.parse(canReapplyAt)-serverNow)/1000)) : 0; }
export function countdownText(seconds:number) { return `${Math.floor(seconds/3600).toString().padStart(2,'0')}:${Math.floor(seconds%3600/60).toString().padStart(2,'0')}:${Math.floor(seconds%60).toString().padStart(2,'0')}`; }

export const moneyPaiseSchema=z.string().regex(/^[1-9]\d{0,11}$/).refine(v=>BigInt(v)<=100000000000n,'Amount is too large.');
export const financeKeySchema=z.string().min(8).max(100).regex(/^[a-zA-Z0-9:_-]+$/);
export function pkrToPaise(value:string):string {if(!/^\d+(?:\.\d{1,2})?$/.test(value.trim()))throw new Error('Enter PKR with up to two decimal places.');const [whole,fraction='']=value.trim().split('.');return (BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'))).toString();}
export function displayPkr(paise:string):string {const value=BigInt(paise);const absolute=value<0n?-value:value;return `${value<0n?'-':''}PKR ${(absolute/100n).toLocaleString('en-PK')}.${(absolute%100n).toString().padStart(2,'0')}`;}
export type WalletEntry={id:string;sequence:string;type:string;direction:'CREDIT'|'DEBIT';amountPaise:string;balanceAfterPaise:string;reference:string;rideId:string|null;createdAt:string;canCorrect?:boolean;correctsEntryId?:string|null;effectiveAmountPaise?:string|null;creditCorrections?:{id:string;previousAmountPaise:string;correctedAmountPaise:string;reason:string;createdAt:string}[]};
export type WalletOverview={walletId:string;balancePaise:string;reservedPaise:string;availablePaise:string;minimumBalancePaise:string;commissionRateBps:number;commissionOverrideBps:number|null;driverStatus:string;eligible:boolean;eligibilityReason:string|null;completedRides:number;cancelledRides:number;rechargeBasePaise:string;rechargeUsedPaise:string;incomePaise:string;commissionPaidPaise:string;paymentMethods:string[];developmentPayments:boolean};
export type WalletNotification={id:string;kind:string;title:string;message:string;createdAt:string;readAt:string|null};
export type FinanceRequest={id:string;walletId:string;provider:string;providerReference:string|null;amountPaise:string;status:string;createdAt:string;reviewNote:string|null;reviewedById:string|null;proofId?:string|null;confirmedAt?:string|null;paidAt?:string|null;driver?:{id:string;fullName:string|null;phone:string};payoutAccount?:{holder:string;account:string;bank?:string}};
export type CommissionChange={id:string;scope:string;driverId:string|null;oldRateBps:number;newRateBps:number;oldOverrideBps:number|null;newOverrideBps:number|null;adminId:string;reason:string;createdAt:string};

export const reportDefinitions={
 wallets:{title:'Driver wallets & income',dated:false,statuses:[],driver:true},
 'wallet-statement':{title:'Driver wallet statement',dated:true,statuses:[],driver:true},
 commissions:{title:'Ride commission collection',dated:true,statuses:[],driver:true},
 rides:{title:'Rides & cancellations',dated:true,statuses:['SEARCHING','ACCEPTED','ARRIVED','STARTED','COMPLETED','CANCELLED'],driver:true},
 'top-ups':{title:'Deposits & top-ups',dated:true,statuses:['PENDING','SUCCEEDED','REJECTED','FAILED'],driver:true},
 withdrawals:{title:'Withdrawals',dated:true,statuses:['PENDING','PROCESSING','SUCCEEDED','REJECTED','FAILED'],driver:true},
 corrections:{title:'Credit reversals & corrections',dated:true,statuses:[],driver:true},
 'driver-status':{title:'Driver verification & status',dated:false,statuses:['PENDING','VERIFIED','REJECTED','SUSPENDED'],driver:true},
 'profile-requests':{title:'Profile update requests',dated:true,statuses:['PENDING','APPROVED','REJECTED'],driver:true},
 accounts:{title:'Account directory',dated:false,statuses:['ACTIVE','DEACTIVATED','SUSPENDED','BLOCKED'],driver:false},
 'commission-changes':{title:'Commission rate changes',dated:true,statuses:[],driver:true},
} as const;
export type ReportKind=keyof typeof reportDefinitions;
export type AdminReport={kind:ReportKind;title:string;generatedAt:string;timezone:string;filters:{label:string;value:string}[];columns:{key:string;label:string}[];rows:Record<string,string>[];totals:{label:string;value:string}[];notes:string[]};
