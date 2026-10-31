import {
  addDays,
  changePasswordSchema,
  ERROR_CODES,
  loginSchema,
  otpRequestSchema,
  otpVerifySchema,
  registerOwnerSchema,
  resetPasswordSchema,
  todayIST,
} from '@pg/shared';
import { and, desc, eq, gt, inArray, isNull, or } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client';
import { invitations, otpCodes, properties, sessions, students, subscriptionEvents, tenants, users } from '../db/schema';
import { env } from '../env';
import { assertTenantUsable, authenticate, buildMe, createSession, router, type Tenant, type User } from '../lib/context';
import { hashPassword, randomOtp, sha256, verifyPassword } from '../lib/crypto';
import { AppError, conflict, isUniqueViolation, notFound, parseBody, rateLimit } from '../lib/http';
import { logActivity, notifyManagers } from '../lib/notify';
import { exposeDevOtp, sendSms } from '../lib/sms';

const auth = router();

async function tenantOf(db: Db, user: User): Promise<Tenant | null> {
  if (!user.tenantId) return null;
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, user.tenantId)).limit(1);
  return tenant ?? null;
}

async function issueOtp(db: Db, phone: string, purpose: string) {
  rateLimit(`otp:${purpose}:${phone}`, 5, 10 * 60_000);
  const code = randomOtp();
  await db.insert(otpCodes).values({ phone, purpose, codeHash: sha256(`${phone}:${code}`), expiresAt: new Date(Date.now() + 10 * 60_000) });
  await sendSms(phone, `${code} is your PG Manager verification code. It expires in 10 minutes.`);
  return exposeDevOtp() ? { devCode: code } : {};
}

async function consumeOtp(db: Db, phone: string, purpose: string, code: string) {
  const [otp] = await db
    .select()
    .from(otpCodes)
    .where(and(eq(otpCodes.phone, phone), eq(otpCodes.purpose, purpose), isNull(otpCodes.consumedAt), gt(otpCodes.expiresAt, new Date())))
    .orderBy(desc(otpCodes.createdAt))
    .limit(1);
  const invalidCode = new AppError(400, 'That code is incorrect or has expired');
  if (!otp || otp.attempts >= 5) throw invalidCode;
  if (otp.codeHash !== sha256(`${phone}:${code}`)) {
    await db.update(otpCodes).set({ attempts: otp.attempts + 1 }).where(eq(otpCodes.id, otp.id));
    throw invalidCode;
  }
  await db.update(otpCodes).set({ consumedAt: new Date() }).where(eq(otpCodes.id, otp.id));
}

auth.post('/register-owner', async (c) => {
  const input = await parseBody(c, registerOwnerSchema);
  rateLimit(`register:${input.phone}`, 5, 60 * 60_000);
  const db = c.get('db');
  const passwordHash = await hashPassword(input.password);
  try {
    const user = await db.transaction(async (tx) => {
      const [tenant] = await tx
        .insert(tenants)
        .values({
          businessName: input.businessName,
          ownerName: input.ownerName,
          ownerPhone: input.phone,
          ownerEmail: input.email,
          plan: 'trial',
          expiresAt: addDays(todayIST(), env.trialDays),
        })
        .returning();
      const [owner] = await tx
        .insert(users)
        .values({ tenantId: tenant.id, role: 'owner', name: input.ownerName, phone: input.phone, email: input.email, passwordHash })
        .returning();
      await tx.insert(subscriptionEvents).values({ tenantId: tenant.id, action: 'registered', plan: 'trial', planPrice: 0, expiresAt: tenant.expiresAt, actorUserId: owner.id });
      return owner;
    });
    const token = await createSession(db, user.id);
    return c.json({ token, ...(await buildMe(db, user)) }, 201);
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict('An account with this phone number or email already exists');
    throw error;
  }
});

auth.post('/login', async (c) => {
  const input = await parseBody(c, loginSchema);
  const identifier = input.identifier.trim().toLowerCase().replace(/^\+91/, '');
  rateLimit(`login:${identifier}`, 10, 10 * 60_000);
  const db = c.get('db');
  const candidates = await db
    .select()
    .from(users)
    .where(or(eq(users.phone, identifier), eq(users.email, identifier)))
    .orderBy(desc(users.active), desc(users.createdAt));

  let match: User | null = null;
  for (const candidate of candidates) {
    if (await verifyPassword(input.password, candidate.passwordHash)) {
      match = candidate;
      break;
    }
  }
  if (!match) throw new AppError(401, 'Incorrect phone/email or password');
  if (!match.active) throw new AppError(403, 'This account has been deactivated. Please contact your PG.', ERROR_CODES.USER_INACTIVE);
  if (match.role !== 'super_admin') assertTenantUsable(await tenantOf(db, match));
  const token = await createSession(db, match.id);
  return c.json({ token, ...(await buildMe(db, match)) });
});

// Responds the same whether or not the number is registered, so this cannot be used to discover students.
auth.post('/otp/request', async (c) => {
  const { phone } = await parseBody(c, otpRequestSchema);
  const db = c.get('db');
  const [user] = await db.select().from(users).where(and(eq(users.phone, phone), eq(users.role, 'student'), eq(users.active, true))).limit(1);
  if (!user) return c.json({ sent: true });
  return c.json({ sent: true, ...(await issueOtp(db, phone, 'login')) });
});

auth.post('/otp/verify', async (c) => {
  const { phone, code } = await parseBody(c, otpVerifySchema);
  const db = c.get('db');
  await consumeOtp(db, phone, 'login', code);
  const [user] = await db
    .select()
    .from(users)
    .where(and(eq(users.phone, phone), eq(users.role, 'student'), eq(users.active, true)))
    .orderBy(desc(users.createdAt))
    .limit(1);
  if (!user) throw new AppError(400, 'That code is incorrect or has expired');
  assertTenantUsable(await tenantOf(db, user));
  // Logging in by OTP proves the phone number just as following the invitation link does.
  await db.update(students).set({ status: 'profile_incomplete' }).where(and(eq(students.userId, user.id), inArray(students.status, ['invitation_pending', 'invitation_sent'])));
  const token = await createSession(db, user.id);
  return c.json({ token, ...(await buildMe(db, user)) });
});

auth.post('/password/forgot', async (c) => {
  const { phone } = await parseBody(c, otpRequestSchema);
  const db = c.get('db');
  const [user] = await db.select().from(users).where(and(eq(users.phone, phone), eq(users.active, true))).limit(1);
  if (!user) return c.json({ sent: true });
  return c.json({ sent: true, ...(await issueOtp(db, phone, 'reset')) });
});

auth.post('/password/reset', async (c) => {
  const { phone, code, newPassword } = await parseBody(c, resetPasswordSchema);
  const db = c.get('db');
  await consumeOtp(db, phone, 'reset', code);
  const matches = await db.select().from(users).where(eq(users.phone, phone));
  const passwordHash = await hashPassword(newPassword);
  for (const user of matches) {
    await db.update(users).set({ passwordHash }).where(eq(users.id, user.id));
    await db.delete(sessions).where(eq(sessions.userId, user.id));
  }
  return c.json({ ok: true });
});

// --- Student invitation -------------------------------------------------------------------------

async function loadInvite(db: Db, token: string) {
  const [row] = await db
    .select({ invitation: invitations, student: students, tenant: tenants, property: properties })
    .from(invitations)
    .innerJoin(students, eq(students.id, invitations.studentId))
    .innerJoin(tenants, eq(tenants.id, invitations.tenantId))
    .innerJoin(properties, eq(properties.id, students.propertyId))
    .where(eq(invitations.tokenHash, sha256(token)))
    .limit(1);
  if (!row || row.invitation.revokedAt || row.student.status === 'checked_out') throw notFound('Invitation');
  if (row.invitation.expiresAt < new Date()) throw new AppError(410, 'This invitation has expired. Ask your PG to send a new one.');
  assertTenantUsable(row.tenant);
  return row;
}

auth.get('/invite/:token', async (c) => {
  const { student, property, invitation } = await loadInvite(c.get('db'), c.req.param('token'));
  return c.json({
    studentName: student.name,
    pgName: property.name,
    phoneMasked: `******${student.phone.slice(-4)}`,
    accepted: !!invitation.acceptedAt,
  });
});

auth.post('/invite/:token/otp', async (c) => {
  const db = c.get('db');
  const { student } = await loadInvite(db, c.req.param('token'));
  return c.json({ sent: true, ...(await issueOtp(db, student.phone, 'invite')) });
});

auth.post('/invite/:token/verify', async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ code: z.string().trim().length(6, 'Enter the 6-digit code') }));
  const { student, invitation } = await loadInvite(db, c.req.param('token'));
  await consumeOtp(db, student.phone, 'invite', body.code);
  await db.transaction(async (tx) => {
    await tx.update(invitations).set({ acceptedAt: new Date() }).where(eq(invitations.id, invitation.id));
    if (['invitation_pending', 'invitation_sent'].includes(student.status)) {
      await tx.update(students).set({ status: 'profile_incomplete' }).where(eq(students.id, student.id));
    }
    await tx.update(users).set({ active: true }).where(eq(users.id, student.userId));
    await logActivity(tx, { id: student.userId, name: student.name, tenantId: student.tenantId }, {
      action: 'student.invite_accepted', propertyId: student.propertyId, entityType: 'student', entityId: student.id, summary: `${student.name} verified their phone number`,
    });
    await notifyManagers(tx, student.tenantId, student.propertyId, 'students', {
      type: 'invite_accepted', title: 'Invitation accepted', body: `${student.name} verified their phone and is completing their profile.`, link: `/students/${student.id}`,
    });
  });
  const [user] = await db.select().from(users).where(eq(users.id, student.userId)).limit(1);
  const token = await createSession(db, user.id);
  return c.json({ token, ...(await buildMe(db, user)) });
});

// --- Signed-in ------------------------------------------------------------------------------------

auth.get('/me', authenticate, async (c) => c.json(await buildMe(c.get('db'), c.get('user'))));

auth.post('/logout', authenticate, async (c) => {
  const token = c.req.header('Authorization')!.slice(7);
  await c.get('db').delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
  return c.json({ ok: true });
});

auth.post('/change-password', authenticate, async (c) => {
  const input = await parseBody(c, changePasswordSchema);
  const user = c.get('user');
  // Students who joined by OTP have no password yet, so there is nothing for them to confirm.
  if (user.passwordHash && !(await verifyPassword(input.currentPassword ?? '', user.passwordHash))) {
    throw new AppError(400, 'Your current password is incorrect');
  }
  const db = c.get('db');
  await db.update(users).set({ passwordHash: await hashPassword(input.newPassword) }).where(eq(users.id, user.id));
  const current = sha256(c.req.header('Authorization')!.slice(7));
  const others = await db.select().from(sessions).where(eq(sessions.userId, user.id));
  const stale = others.filter((s) => s.tokenHash !== current).map((s) => s.id);
  if (stale.length) await db.delete(sessions).where(inArray(sessions.id, stale));
  return c.json({ ok: true });
});

export default auth;
