import { resolve } from 'node:path';

const isProd = process.env.NODE_ENV === 'production';

function secret(name: string, devDefault: string): string {
  const value = process.env[name];
  if (value) return value;
  if (isProd) throw new Error(`${name} must be set in production`);
  return devDefault;
}

const smsProvider = process.env.SMS_PROVIDER ?? 'console';
if (isProd && smsProvider === 'console') {
  throw new Error('Set SMS_PROVIDER in production. See src/lib/sms.ts. Students cannot log in without it.');
}

export const env = {
  isProd,
  isTest: process.env.NODE_ENV === 'test' || !!process.env.VITEST,
  port: Number(process.env.PORT ?? 4000),
  /** Postgres connection string. When empty, an embedded PGlite database in DATA_DIR is used for development. */
  databaseUrl: process.env.DATABASE_URL ?? '',
  dataDir: resolve(process.env.DATA_DIR ?? '.data'),
  /** 32+ characters. Rotating this makes stored identity numbers unreadable. */
  encryptionKey: secret('ENCRYPTION_KEY', 'dev-only-encryption-key-change-me-in-production'),
  webUrl: process.env.WEB_URL ?? 'http://localhost:5173',
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://localhost:8081').split(',').map((s) => s.trim()),
  trialDays: Number(process.env.TRIAL_DAYS ?? 14),
  supportContact: process.env.SUPPORT_CONTACT ?? 'support@pgmanager.example',
  /** 'console' logs OTPs and invitations to the server log. See lib/sms.ts to connect a real provider. */
  smsProvider,
  superAdminEmail: process.env.SUPER_ADMIN_EMAIL ?? '',
  superAdminPassword: process.env.SUPER_ADMIN_PASSWORD ?? '',
  jobsEnabled: process.env.JOBS_ENABLED !== 'false',
};
