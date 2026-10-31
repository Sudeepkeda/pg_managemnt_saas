import { eq } from 'drizzle-orm';
import { env } from '../env';
import { hashPassword } from '../lib/crypto';
import type { Db } from './client';
import { users } from './schema';

/** Creates the platform's first super admin from the environment. Does nothing once one exists. */
export async function ensureSuperAdmin(db: Db) {
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.role, 'super_admin')).limit(1);
  if (existing.length) return;
  if (!env.superAdminEmail || !env.superAdminPassword) {
    if (env.isProd) console.warn('[bootstrap] No super admin exists. Set SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD.');
    return;
  }
  await db.insert(users).values({
    role: 'super_admin',
    name: 'Platform Admin',
    email: env.superAdminEmail.toLowerCase(),
    passwordHash: await hashPassword(env.superAdminPassword),
  });
}
