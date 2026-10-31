import { addDays, diffDays, ERROR_CODES, formatDate, todayIST, type Permission, type SubscriptionState } from '@pg/shared';
import { and, eq, gt, inArray } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import { Hono } from 'hono';
import type { Db } from '../db/client';
import { properties, sessions, students, tenants, users } from '../db/schema';
import { env } from '../env';
import { randomToken, sha256 } from './crypto';
import { AppError, forbidden, notFound } from './http';

export type User = typeof users.$inferSelect;
export type Tenant = typeof tenants.$inferSelect;
export type Property = typeof properties.$inferSelect;
export type Student = typeof students.$inferSelect;

export type AppEnv = { Variables: { db: Db; user: User; tenant: Tenant | null } };
export const router = () => new Hono<AppEnv>();
export type Ctx = Context<AppEnv>;

export function subscriptionState(tenant: Tenant, today = todayIST()): SubscriptionState {
  if (!tenant.active) return 'inactive';
  if (tenant.expiresAt < today) return 'expired';
  return tenant.plan === 'trial' ? 'trial' : 'active';
}

export function tenantSummary(tenant: Tenant) {
  return {
    id: tenant.id,
    businessName: tenant.businessName,
    plan: tenant.plan,
    planPrice: tenant.planPrice,
    expiresAt: tenant.expiresAt,
    state: subscriptionState(tenant),
    daysLeft: diffDays(todayIST(), tenant.expiresAt),
  };
}

/** Owner, staff and students are all locked out once the subscription lapses or is deactivated. */
export function assertTenantUsable(tenant: Tenant | null) {
  if (!tenant) throw new AppError(403, 'Account not found', ERROR_CODES.ACCOUNT_INACTIVE);
  const state = subscriptionState(tenant);
  const contact = `Please contact ${tenant.businessName ? 'the PG owner or ' : ''}support (${env.supportContact}).`;
  if (state === 'inactive') {
    throw new AppError(403, `This PG account has been deactivated. ${contact}`, ERROR_CODES.ACCOUNT_INACTIVE);
  }
  if (state === 'expired') {
    throw new AppError(403, `This PG's subscription expired on ${formatDate(tenant.expiresAt)}. Renew it to continue. ${contact}`, ERROR_CODES.SUBSCRIPTION_EXPIRED);
  }
}

export async function createSession(db: Db, userId: string) {
  const token = randomToken();
  await db.insert(sessions).values({
    userId,
    tokenHash: sha256(token),
    expiresAt: new Date(`${addDays(todayIST(), 30)}T00:00:00+05:30`),
  });
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, userId));
  return token;
}

export const authenticate: MiddlewareHandler<AppEnv> = async (c, next) => {
  const header = c.req.header('Authorization');
  const token = header?.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) throw new AppError(401, 'Please log in', ERROR_CODES.UNAUTHENTICATED);
  const db = c.get('db');
  const [row] = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date())))
    .limit(1);
  if (!row) throw new AppError(401, 'Your session has expired. Please log in again.', ERROR_CODES.UNAUTHENTICATED);
  if (!row.user.active) throw new AppError(403, 'This account has been deactivated. Please contact your PG.', ERROR_CODES.USER_INACTIVE);

  let tenant: Tenant | null = null;
  if (row.user.role !== 'super_admin') {
    [tenant] = await db.select().from(tenants).where(eq(tenants.id, row.user.tenantId!)).limit(1);
    assertTenantUsable(tenant ?? null);
  }
  c.set('user', row.user);
  c.set('tenant', tenant);
  await next();
};

export const requireRole = (...roles: string[]): MiddlewareHandler<AppEnv> => async (c, next) => {
  if (!roles.includes(c.get('user').role)) throw forbidden();
  await next();
};

export const hasPermission = (user: User, permission: Permission) =>
  user.role === 'owner' || (user.role === 'staff' && user.permissions.includes(permission));

export const requirePerm = (permission: Permission): MiddlewareHandler<AppEnv> => async (c, next) => {
  if (!hasPermission(c.get('user'), permission)) throw forbidden();
  await next();
};

/** Owner and staff only; the tenant is guaranteed set past `authenticate`. */
export const tenantId = (c: Ctx) => c.get('user').tenantId!;

export async function allowedPropertyIds(c: Ctx): Promise<string[]> {
  const user = c.get('user');
  const rows = await c.get('db').select({ id: properties.id }).from(properties).where(eq(properties.tenantId, user.tenantId!));
  const ids = rows.map((r) => r.id);
  return user.role === 'owner' ? ids : ids.filter((id) => user.propertyIds.includes(id));
}

/** Properties a list request covers: the `propertyId` filter if given and allowed, otherwise all the caller may see. */
export async function scopedPropertyIds(c: Ctx): Promise<string[]> {
  const allowed = await allowedPropertyIds(c);
  const requested = c.req.query('propertyId');
  if (!requested) return allowed;
  if (!allowed.includes(requested)) throw notFound('Property');
  return [requested];
}

export async function loadProperty(c: Ctx, id: string): Promise<Property> {
  const allowed = await allowedPropertyIds(c);
  if (!allowed.includes(id)) throw notFound('Property');
  const [row] = await c.get('db').select().from(properties).where(eq(properties.id, id)).limit(1);
  return row;
}

export async function loadStudent(c: Ctx, id: string): Promise<Student> {
  const [row] = await c.get('db').select().from(students).where(and(eq(students.id, id), eq(students.tenantId, tenantId(c)))).limit(1);
  if (!row) throw notFound('Student');
  const allowed = await allowedPropertyIds(c);
  if (!allowed.includes(row.propertyId)) throw notFound('Student');
  return row;
}

/** The logged-in student's own record. Portal routes never accept a student id from the client. */
export async function currentStudent(c: Ctx): Promise<Student> {
  const user = c.get('user');
  const rows = await c.get('db').select().from(students).where(eq(students.userId, user.id));
  const current = rows.find((s) => s.status !== 'checked_out') ?? rows[0];
  if (!current) throw notFound('Student profile');
  return current;
}

export const inProperties = (column: any, ids: string[]) => (ids.length ? inArray(column, ids) : inArray(column, ['00000000-0000-0000-0000-000000000000']));

export function publicUser(user: User) {
  const { passwordHash: _omit, ...rest } = user;
  return rest;
}

export function publicStudent(student: Student) {
  const { aadhaarEnc: _a, altIdEnc: _b, ...rest } = student;
  return { ...rest, hasAadhaar: !!student.aadhaarEnc, hasAltId: !!student.altIdEnc };
}

export async function buildMe(db: Db, user: User) {
  if (user.role === 'super_admin') return { user: publicUser(user), tenant: null, properties: [], student: null };
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, user.tenantId!)).limit(1);
  const props = await db
    .select({ id: properties.id, name: properties.name })
    .from(properties)
    .where(eq(properties.tenantId, user.tenantId!))
    .orderBy(properties.createdAt);
  let student = null;
  if (user.role === 'student') {
    const rows = await db.select().from(students).where(eq(students.userId, user.id));
    const current = rows.find((s) => s.status !== 'checked_out') ?? rows[0];
    student = current ? publicStudent(current) : null;
  }
  const visible =
    user.role === 'owner'
      ? props
      : user.role === 'staff'
        ? props.filter((p) => user.propertyIds.includes(p.id))
        : props.filter((p) => p.id === student?.propertyId);
  return { user: publicUser(user), tenant: tenantSummary(tenant), properties: visible, student };
}
