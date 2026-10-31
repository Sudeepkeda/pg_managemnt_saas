import { addDays, diffDays, formatDate, formatPeriod, periodOf, todayIST } from '@pg/shared';
import { and, eq, inArray, ne } from 'drizzle-orm';
import type { Db } from '../db/client';
import { invoices, properties, students, tenants, users } from '../db/schema';
import { subscriptionState } from '../lib/context';
import { notify, notifyManagers } from '../lib/notify';
import { applyLateFees, generateInvoicesForProperty, syncOverdue } from './billing';

const EXPIRY_REMINDER_DAYS = [7, 3, 1, 0];
const DUE_REMINDER_DAYS = [3, 0];

/**
 * Safe to run any number of times: invoices are protected by a unique index and reminders by a
 * dedupe key, so this can run hourly and survive restarts or a second API instance.
 */
export async function runDailyJobs(db: Db, today = todayIST()) {
  const summary = { invoices: 0, reminders: 0 };
  await syncOverdue(db, today);

  const allTenants = await db.select().from(tenants);
  for (const tenant of allTenants) {
    const state = subscriptionState(tenant, today);
    if (state === 'inactive') continue;

    const daysLeft = diffDays(today, tenant.expiresAt);
    if (EXPIRY_REMINDER_DAYS.includes(daysLeft)) {
      const [owner] = await db.select().from(users).where(and(eq(users.tenantId, tenant.id), eq(users.role, 'owner'))).limit(1);
      if (owner) {
        await notify(db, owner.id, {
          tenantId: tenant.id,
          type: 'subscription_expiry',
          title: daysLeft === 0 ? 'Your subscription expires today' : `Your subscription expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`,
          body: `Renew before ${formatDate(tenant.expiresAt)} to keep access for you, your staff and your students.`,
          link: '/settings/subscription',
          dedupeKey: `sub-expiry:${tenant.expiresAt}:${daysLeft}`,
        });
        summary.reminders += 1;
      }
    }
    // An expired account stays frozen: no new invoices or student reminders until it is renewed.
    if (state === 'expired') continue;

    const props = await db.select().from(properties).where(eq(properties.tenantId, tenant.id));
    for (const property of props) {
      if (property.autoGenerateInvoices && Number(today.slice(8, 10)) >= property.invoiceDay) {
        const result = await generateInvoicesForProperty(db, property, periodOf(today));
        summary.invoices += result.created;
      }
      if (property.autoApplyLateFee) await applyLateFees(db, property, today);
    }

    const open = await db
      .select({ invoice: invoices, userId: students.userId, studentName: students.name })
      .from(invoices)
      .innerJoin(students, eq(students.id, invoices.studentId))
      .where(and(eq(invoices.tenantId, tenant.id), inArray(invoices.status, ['unpaid', 'partial', 'overdue']), ne(students.status, 'checked_out')));
    for (const { invoice, userId } of open) {
      const days = diffDays(today, invoice.dueDate);
      const base = { tenantId: tenant.id, link: `/portal/invoices/${invoice.id}` };
      if (DUE_REMINDER_DAYS.includes(days)) {
        await notify(db, userId, { ...base, type: 'rent_due', title: days === 0 ? 'Rent is due today' : `Rent is due in ${days} days`, body: `Invoice ${invoice.number} for ${formatPeriod(invoice.period)} is due on ${formatDate(invoice.dueDate)}.`, dedupeKey: `due:${invoice.id}:${days}` });
        summary.reminders += 1;
      }
      // Remind on the first overdue day and then weekly, so a late payer isn't nagged every day.
      if (days < 0 && -days % 7 === 1) {
        await notify(db, userId, { ...base, type: 'rent_overdue', title: 'Rent is overdue', body: `Invoice ${invoice.number} was due on ${formatDate(invoice.dueDate)}. Please pay as soon as you can.`, dedupeKey: `overdue:${invoice.id}:${-days}` });
        summary.reminders += 1;
      }
    }

    const current = await db.select().from(students).where(and(eq(students.tenantId, tenant.id), ne(students.status, 'checked_out')));
    for (const student of current) {
      if (['invitation_sent', 'profile_incomplete'].includes(student.status) && diffDays(student.createdAt.toISOString().slice(0, 10), today) % 3 === 0 && student.createdAt.toISOString().slice(0, 10) !== today) {
        await notify(db, student.userId, { tenantId: tenant.id, type: 'profile_reminder', title: 'Please complete your profile', body: 'Your PG needs your details to finish your registration.', link: '/portal/profile', dedupeKey: `profile:${student.id}:${today}` });
        summary.reminders += 1;
      }
      if (student.expectedCheckoutDate && student.expectedCheckoutDate >= today && student.expectedCheckoutDate <= addDays(today, 3)) {
        const key = `checkout:${student.id}:${student.expectedCheckoutDate}`;
        await notify(db, student.userId, { tenantId: tenant.id, type: 'checkout_reminder', title: 'Upcoming checkout', body: `Your checkout is planned for ${formatDate(student.expectedCheckoutDate)}.`, link: '/portal/room', dedupeKey: key });
        await notifyManagers(db, tenant.id, student.propertyId, 'students', { type: 'checkout_reminder', title: 'Upcoming checkout', body: `${student.name} is due to check out on ${formatDate(student.expectedCheckoutDate)}.`, link: `/students/${student.id}`, dedupeKey: key });
        summary.reminders += 1;
      }
    }
  }
  return summary;
}

export function startScheduler(db: Db) {
  const run = () => runDailyJobs(db).catch((error) => console.error('[jobs] failed', error));
  void run();
  return setInterval(run, 60 * 60 * 1000);
}
