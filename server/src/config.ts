import { z } from 'zod';

const envSchema = z.object({
  EXPO_ACCESS_TOKEN: z.string().optional(),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('127.0.0.1'), PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.string().url(), REDIS_URL: z.string().url().optional(),
  DEMO_MODE: z.stringbool().default(false), DEMO_PHONE_ALLOWLIST: z.string().default(''),
  JWT_SECRET: z.string().min(32), OTP_HASH_SECRET: z.string().min(32),
  DATA_ENCRYPTION_KEY: z.string().regex(/^[a-f0-9]{64}$/i),
  JWT_ISSUER: z.string().default('safar-api'), JWT_AUDIENCE: z.string().default('safar-apps'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(600),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(30),
  OTP_TTL_SECONDS: z.coerce.number().int().min(60).max(600).default(300),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
  OTP_RESEND_SECONDS: z.coerce.number().int().min(30).max(300).default(60),
  OTP_PHONE_HOURLY_LIMIT: z.coerce.number().int().min(1).max(10).default(5),
  OTP_IP_HOURLY_LIMIT: z.coerce.number().int().min(1).max(100).default(20),
  OTP_PROVIDER: z.enum(['mock', 'twilio']).default('mock'),
  TWILIO_ACCOUNT_SID: z.string().optional(), TWILIO_AUTH_TOKEN: z.string().optional(), TWILIO_FROM: z.string().optional(),
  CORS_ORIGINS: z.string().default('http://localhost:3000,http://localhost:8081'),
  NOMINATIM_SEARCH_URL:z.url().default('https://nominatim.openstreetmap.org/search'),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(3).default(0),
  LOG_LEVEL: z.enum(['silent', 'error', 'warn', 'info', 'debug']).default('info'),
  PAYMENT_PROVIDER:z.enum(['mock','bank_transfer']).default('mock'),
  PAYMENT_WEBHOOK_SECRET:z.string().min(32).optional(),
  SUPABASE_URL:z.union([z.string().url(),z.literal('')]).optional(),SUPABASE_PUBLISHABLE_KEY:z.union([z.string().min(20),z.literal('')]).optional(),
  LEGACY_ADMIN_LINK_EMAIL:z.string().email().default('admin@safar.test'),
  LEGACY_ADMIN_LINK_TARGET_PHONE:z.string().regex(/^\+923\d{9}$/).default('+923000000001'),
  STORAGE_DRIVER:z.enum(['local','s3']).default('local'),
  S3_ENDPOINT:z.string().optional(),S3_REGION:z.string().default('us-east-1'),S3_BUCKET:z.string().default('safar-private'),S3_ACCESS_KEY:z.string().optional(),S3_SECRET_KEY:z.string().optional(),S3_FORCE_PATH_STYLE:z.union([z.boolean(),z.enum(['true','false'])]).default(true).transform(v=>v===true||v==='true'),
});

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) throw new Error(`Invalid environment: ${parsed.error.issues.map((issue) => issue.path.join('.')).join(', ')}`);
  const config = parsed.data;
  const origins = config.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
  const demoPhoneAllowlist = config.DEMO_PHONE_ALLOWLIST.split(',').map((s) => s.trim()).filter(Boolean);
  if (demoPhoneAllowlist.some((phone) => !/^\+923\d{9}$/.test(phone))) throw new Error('DEMO_PHONE_ALLOWLIST must contain Pakistan mobile numbers in +923XXXXXXXXX format.');
  if (!origins.length || origins.some((origin) => { try { return new URL(origin).origin !== origin; } catch { return true; } })) {
    throw new Error('CORS_ORIGINS must contain exact origins without paths or wildcards.');
  }
  if (config.JWT_SECRET === config.OTP_HASH_SECRET || /GENERATE_|change.me|replace.me/i.test(config.JWT_SECRET + config.OTP_HASH_SECRET)) {
    throw new Error('Generate independent JWT_SECRET and OTP_HASH_SECRET values with npm run setup:platform.');
  }
  if (config.NODE_ENV === 'production') {
    if(config.SUPABASE_URL && !config.SUPABASE_URL.startsWith('https://')) throw new Error('Production SAFAR identity verification requires HTTPS.');
    if (config.DEMO_MODE) {
      if (config.OTP_PROVIDER !== 'mock' || demoPhoneAllowlist.length === 0) throw new Error('Demo mode needs mock OTP and at least one allowlisted test phone.');
    } else {
      if (config.OTP_PROVIDER === 'mock') throw new Error('Mock OTP is forbidden in production. Configure a real SMS provider.');
      if(config.STORAGE_DRIVER!=='s3') throw new Error('Production documents require private S3-compatible storage.');
    }
    if(config.S3_ENDPOINT && !config.S3_ENDPOINT.startsWith('https://')) throw new Error('Production S3 endpoints require HTTPS.');
    if (origins.some((origin) => !origin.startsWith('https://'))) throw new Error('Production browser origins must use HTTPS.');
    if (config.JWT_SECRET.length < 64 || config.OTP_HASH_SECRET.length < 64) throw new Error('Production authentication secrets must contain at least 64 characters.');
  }
  if(config.STORAGE_DRIVER==='s3' && (!config.S3_ACCESS_KEY || !config.S3_SECRET_KEY || /GENERATE_/.test(config.S3_SECRET_KEY))) throw new Error('Configure private S3 credentials.');
  if (config.OTP_PROVIDER === 'twilio' && (!/^AC[a-f0-9]{32}$/i.test(config.TWILIO_ACCOUNT_SID ?? '') || !config.TWILIO_AUTH_TOKEN || !config.TWILIO_FROM)) {
    throw new Error('Twilio requires ACCOUNT_SID, AUTH_TOKEN, and FROM configuration.');
  }
  return { ...config, origins, demoPhoneAllowlist };
}
export type Config = ReturnType<typeof loadConfig>;
