import {
  addDays,
  addMonthsToPeriod,
  createTenantSchema,
  formatDate,
  PLAN_MONTHS,
  periodOf,
  reasonSchema,
  reminderSchema,
  todayIST,
  updateSubscriptionSchema,
  type Plan,
} from '@pg/shared';
import { and, count, desc, eq, ilike, inArray, ne, or } from 'drizzle-orm';
import type { Db } from '../db/client';
import { activityLog, beds, properties, rooms, sessions, students, subscriptionEvents, tenants, users } from '../db/schema';
import { requireRole, router, subscriptionState, tenantSummary, type Tenant } from '../lib/context';
import { hashPassword } from '../lib/crypto';
import { conflict, isUniqueViolation, notFound, parseBody } from '../lib/http';
import { logActivity, notify } from '../lib/notify';

const admin = router();
admin.use('*', requireRole('super_admin'));

async function tenantCounts(db: Db) {
  const rows = await db
    .select({ tenantId: students.tenantId, propertyId: students.propertyId, n: count() })
    .from(students)
    .where(ne(students.status, 'checked_out'))
    .groupBy(students.tenantId, students.propertyId);
  const byTenant = new Map<string, number>();
  const byProperty = new Map<string, number>();
  for (const row of rows) {
    byTenant.set(row.tenantId, (byTenant.get(row.tenantId) ?? 0) + row.n);
    byProperty.set(row.propertyId, row.n);
  }
  return { byTenant, byProperty };
}

/** Monthly value of a subscription, whatever period it is billed over. */
const monthlyValue = (t: Tenant) => {
  const months = PLAN_MONTHS[t.plan as Plan] ?? 0;
  return months ? Math.round(t.planPrice / months) : 0;
};

admin.get('/dashboard', async (c) => {
  const db = c.get('db');
  const today = todayIST();
  const all = await db.select().from(tenants).orderBy(tenants.expiresAt);
  const { byTenant } = await tenantCounts(db);
  const states = all.map((t) => ({ tenant: t, state: subscriptionState(t, today) }));
  const paying = states.filter((s) => s.state === 'active');
  const mrr = paying.reduce((sum, s) => sum + monthlyValue(s.tenant), 0);
  const thisPeriod = periodOf(today);

  const registrations = Array.from({ length: 6 }, (_, i) => {
    const period = addMonthsToPeriod(thisPeriod, i - 5);
    return { period, count: all.filter((t) => periodOf(todayIST(t.createdAt)) === period).length };
  });
  const renewing = states
    .filter((s) => s.state !== 'inactive' && s.tenant.expiresAt <= addDays(today, 30))
    .map((s) => ({ ...tenantSummary(s.tenant), ownerName: s.tenant.ownerName, ownerPhone: s.tenant.ownerPhone, students: byTenant.get(s.tenant.id) ?? 0 }));

  const [{ n: activeStudents }] = await db.select({ n: count() }).from(students).where(eq(students.status, 'active'));
  const [{ n: totalStudents }] = await db.select({ n: count() }).from(students).where(ne(students.status, 'checked_out'));
  return c.json({
    totalOwners: all.length,
    activeStudents,
    totalStudents,
    activeSubscriptions: paying.length,
    expiredSubscriptions: states.filter((s) => s.state === 'expired').length,
    trialAccounts: states.filter((s) => s.state === 'trial').length,
    inactiveAccounts: states.filter((s) => s.state === 'inactive').length,
    mrr,
    arr: mrr * 12,
    newRegistrations: registrations[5].count,
    registrations,
    renewals: {
      expiringIn7: states.filter((s) => ['active', 'trial'].includes(s.state) && s.tenant.expiresAt <= addDays(today, 7)).length,
      expiringIn30: states.filter((s) => ['active', 'trial'].includes(s.state) && s.tenant.expiresAt <= addDays(today, 30)).length,
      list: renewing,
    },
  });
});

admin.get('/tenants', async (c) => {
  const db = c.get('db');
  const q = c.req.query('q')?.trim();
  const state = c.req.query('state');
  const where = q
    ? or(ilike(tenants.businessName, `%${q}%`), ilike(tenants.ownerName, `%${q}%`), ilike(tenants.ownerPhone, `%${q}%`), ilike(tenants.ownerEmail, `%${q}%`))
    : undefined;
  const rows = await db.select().from(tenants).where(where).orderBy(desc(tenants.createdAt));
  const { byTenant } = await tenantCounts(db);
  const props = await db.select({ tenantId: properties.tenantId, n: count() }).from(properties).groupBy(properties.tenantId);
  const propCount = new Map(props.map((p) => [p.tenantId, p.n]));
  const list = rows
    .map((t) => ({
      ...tenantSummary(t),
      ownerName: t.ownerName,
      ownerPhone: t.ownerPhone,
      ownerEmail: t.ownerEmail,
      createdAt: t.createdAt,
      studentCount: byTenant.get(t.id) ?? 0,
      propertyCount: propCount.get(t.id) ?? 0,
    }))
    .filter((t) => !state || t.state === state);
  return c.json({ tenants: list });
});

// Super admin sets the expiry date when a customer is added.
admin.post('/tenants', async (c) => {
  const input = await parseBody(c, createTenantSchema);
  const db = c.get('db');
  const actor = c.get('user');
  const passwordHash = await hashPassword(input.password);
  try {
    const tenant = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(tenants)
        .values({ businessName: input.businessName, ownerName: input.ownerName, ownerPhone: input.phone, ownerEmail: input.email, plan: input.plan, planPrice: input.planPrice, expiresAt: input.expiresAt })
        .returning();
      await tx.insert(users).values({ tenantId: row.id, role: 'owner', name: input.ownerName, phone: input.phone, email: input.email, passwordHash });
      await tx.insert(subscriptionEvents).values({ tenantId: row.id, action: 'created', plan: input.plan, planPrice: input.planPrice, expiresAt: input.expiresAt, actorUserId: actor.id });
      return row;
    });
    return c.json({ tenant: tenantSummary(tenant) }, 201);
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict('An account with this phone number or email already exists');
    throw error;
  }
});

async function loadTenant(db: Db, id: string) {
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, id)).limit(1);
  if (!tenant) throw notFound('Customer');
  return tenant;
}

admin.get('/tenants/:id', async (c) => {
  const db = c.get('db');
  const tenant = await loadTenant(db, c.req.param('id'));
  const { byProperty } = await tenantCounts(db);
  const props = await db.select().from(properties).where(eq(properties.tenantId, tenant.id)).orderBy(properties.createdAt);
  const bedRows = await db
    .select({ propertyId: beds.propertyId, status: beds.status, n: count() })
    .from(beds)
    .where(eq(beds.tenantId, tenant.id))
    .groupBy(beds.propertyId, beds.status);
  const history = await db.select().from(subscriptionEvents).where(eq(subscriptionEvents.tenantId, tenant.id)).orderBy(desc(subscriptionEvents.createdAt));
  return c.json({
    tenant: { ...tenantSummary(tenant), ownerName: tenant.ownerName, ownerPhone: tenant.ownerPhone, ownerEmail: tenant.ownerEmail, createdAt: tenant.createdAt },
    properties: props.map((p) => ({
      id: p.id, name: p.name, address: p.address, city: p.city, phone: p.phone, email: p.email, type: p.type, floorsCount: p.floorsCount, facilities: p.facilities, foodAvailable: p.foodAvailable,
      activeStudents: byProperty.get(p.id) ?? 0,
      totalBeds: bedRows.filter((b) => b.propertyId === p.id).reduce((sum, b) => sum + b.n, 0),
      occupiedBeds: bedRows.find((b) => b.propertyId === p.id && b.status === 'occupied')?.n ?? 0,
    })),
    history,
  });
});

// A customer with several PGs gets a property picker over this list.
admin.get('/tenants/:id/students', async (c) => {
  const db = c.get('db');
  const tenant = await loadTenant(db, c.req.param('id'));
  const propertyId = c.req.query('propertyId');
  const rows = await db
    .select({
      id: students.id, name: students.name, phone: students.phone, status: students.status, joiningDate: students.joiningDate,
      propertyId: students.propertyId, propertyName: properties.name, roomNumber: rooms.number, bedNumber: beds.number,
    })
    .from(students)
    .innerJoin(properties, eq(properties.id, students.propertyId))
    .leftJoin(beds, eq(beds.id, students.bedId))
    .leftJoin(rooms, eq(rooms.id, beds.roomId))
    .where(and(eq(students.tenantId, tenant.id), propertyId ? eq(students.propertyId, propertyId) : undefined))
    .orderBy(students.name);
  return c.json({ students: rows });
});

admin.patch('/tenants/:id/subscription', async (c) => {
  const input = await parseBody(c, updateSubscriptionSchema);
  const db = c.get('db');
  const actor = c.get('user');
  const tenant = await loadTenant(db, c.req.param('id'));
  await db.transaction(async (tx) => {
    await tx.update(tenants).set({ plan: input.plan, planPrice: input.planPrice, expiresAt: input.expiresAt }).where(eq(tenants.id, tenant.id));
    await tx.insert(subscriptionEvents).values({ tenantId: tenant.id, action: 'renewed', plan: input.plan, planPrice: input.planPrice, expiresAt: input.expiresAt, note: input.note, actorUserId: actor.id });
    await logActivity(tx, actor, { tenantId: tenant.id, action: 'subscription.updated', summary: `Subscription set to ${input.plan} until ${formatDate(input.expiresAt)}` });
  });
  return c.json({ tenant: tenantSummary(await loadTenant(db, tenant.id)) });
});

admin.post('/tenants/:id/activate', async (c) => {
  const db = c.get('db');
  const actor = c.get('user');
  const tenant = await loadTenant(db, c.req.param('id'));
  await db.transaction(async (tx) => {
    await tx.update(tenants).set({ active: true }).where(eq(tenants.id, tenant.id));
    await tx.insert(subscriptionEvents).values({ tenantId: tenant.id, action: 'activated', actorUserId: actor.id });
  });
  return c.json({ tenant: tenantSummary(await loadTenant(db, tenant.id)) });
});

admin.post('/tenants/:id/deactivate', async (c) => {
  const { reason } = await parseBody(c, reasonSchema);
  const db = c.get('db');
  const actor = c.get('user');
  const tenant = await loadTenant(db, c.req.param('id'));
  await db.transaction(async (tx) => {
    await tx.update(tenants).set({ active: false }).where(eq(tenants.id, tenant.id));
    await tx.insert(subscriptionEvents).values({ tenantId: tenant.id, action: 'deactivated', note: reason, actorUserId: actor.id });
    const members = await tx.select({ id: users.id }).from(users).where(eq(users.tenantId, tenant.id));
    if (members.length) await tx.delete(sessions).where(inArray(sessions.userId, members.map((m) => m.id)));
  });
  return c.json({ tenant: tenantSummary(await loadTenant(db, tenant.id)) });
});

admin.post('/tenants/:id/remind', async (c) => {
  const { message } = await parseBody(c, reminderSchema);
  const db = c.get('db');
  const actor = c.get('user');
  const tenant = await loadTenant(db, c.req.param('id'));
  const [owner] = await db.select().from(users).where(and(eq(users.tenantId, tenant.id), eq(users.role, 'owner'))).limit(1);
  if (!owner) throw notFound('Owner');
  await db.transaction(async (tx) => {
    await notify(tx, owner.id, {
      tenantId: tenant.id,
      type: 'subscription_expiry',
      title: 'Subscription renewal reminder',
      body: message || `Your PG Manager subscription expires on ${formatDate(tenant.expiresAt)}. Please renew to avoid losing access.`,
      link: '/settings/subscription',
    });
    await tx.insert(subscriptionEvents).values({ tenantId: tenant.id, action: 'reminder_sent', note: message, actorUserId: actor.id });
  });
  return c.json({ ok: true });
});

admin.get('/activity', async (c) => {
  const rows = await c.get('db').select().from(activityLog).orderBy(desc(activityLog.createdAt)).limit(100);
  return c.json({ activity: rows });
});

export default admin;
