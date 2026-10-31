import {
  formatINR,
  COLLECTED_PAYMENT_STATUSES,
  dueDateFor,
  formatPeriod,
  invoiceStatus,
  proratedRent,
  todayIST,
  type ProrationRule,
} from '@pg/shared';
import { and, asc, eq, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import type { Db, Tx } from '../db/client';
import { beds, depositTransactions, invoiceItems, invoices, payments, paymentEvents, properties, receipts, rooms, students, tenants } from '../db/schema';
import { invalid, notFound } from '../lib/http';
import { logActivity, notify } from '../lib/notify';
import type { Property, Student } from '../lib/context';

type Actor = { id: string; name: string; tenantId: string | null };

const sumOf = (column: any) => sql<string>`coalesce(sum(${column}), 0)`;

export async function recomputeInvoice(db: Tx, invoiceId: string, today = todayIST()) {
  const [invoice] = await db.select().from(invoices).where(eq(invoices.id, invoiceId)).limit(1);
  if (!invoice) throw notFound('Invoice');
  const [{ total }] = await db.select({ total: sumOf(invoiceItems.amount) }).from(invoiceItems).where(eq(invoiceItems.invoiceId, invoiceId));
  const [{ paid }] = await db
    .select({ paid: sumOf(payments.approvedAmount) })
    .from(payments)
    .where(and(eq(payments.invoiceId, invoiceId), inArray(payments.status, COLLECTED_PAYMENT_STATUSES)));
  const next = { total: Number(total), paid: Number(paid) };
  const status = invoiceStatus({ ...next, dueDate: invoice.dueDate, today, cancelled: invoice.status === 'cancelled' });
  const [updated] = await db.update(invoices).set({ ...next, status }).where(eq(invoices.id, invoiceId)).returning();
  return updated;
}

export async function syncOverdue(db: Tx, today = todayIST(), tenantId?: string) {
  await db
    .update(invoices)
    .set({ status: 'overdue' })
    .where(and(inArray(invoices.status, ['unpaid', 'partial']), lt(invoices.dueDate, today), tenantId ? eq(invoices.tenantId, tenantId) : undefined));
}

async function nextSeq(db: Tx, propertyId: string, column: 'invoiceSeq' | 'receiptSeq'): Promise<number> {
  const col = properties[column];
  const [row] = await db.update(properties).set({ [column]: sql`${col} + 1` }).where(eq(properties.id, propertyId)).returning({ seq: col });
  return row.seq;
}

/** Balance across a student's open invoices. Negative means they have overpaid. */
export async function studentOutstanding(db: Tx, studentId: string): Promise<number> {
  const [row] = await db
    .select({ balance: sql<string>`coalesce(sum(${invoices.total} - ${invoices.paid}), 0)` })
    .from(invoices)
    .where(and(eq(invoices.studentId, studentId), ne(invoices.status, 'cancelled')));
  return Number(row.balance);
}

/** Advance received and not yet applied to an invoice. */
export async function advanceBalance(db: Tx, studentId: string): Promise<number> {
  const [row] = await db
    .select({
      balance: sql<string>`coalesce(sum(case when ${payments.kind} = 'advance' then ${payments.approvedAmount}
        when ${payments.method} = 'advance_adjustment' then -${payments.approvedAmount} else 0 end), 0)`,
    })
    .from(payments)
    .where(and(eq(payments.studentId, studentId), inArray(payments.status, COLLECTED_PAYMENT_STATUSES)));
  return Number(row.balance);
}

export async function depositSummary(db: Tx, studentId: string) {
  const [{ received }] = await db
    .select({ received: sumOf(payments.approvedAmount) })
    .from(payments)
    .where(and(eq(payments.studentId, studentId), eq(payments.kind, 'deposit'), inArray(payments.status, COLLECTED_PAYMENT_STATUSES)));
  const [{ used }] = await db.select({ used: sumOf(depositTransactions.amount) }).from(depositTransactions).where(eq(depositTransactions.studentId, studentId));
  return { received: Number(received), used: Number(used), held: Number(received) - Number(used) };
}

export async function roomLabel(db: Tx, student: Pick<Student, 'bedId'>) {
  if (!student.bedId) return { roomNumber: '—', bedNumber: '—' };
  const [row] = await db
    .select({ roomNumber: rooms.number, bedNumber: beds.number })
    .from(beds)
    .innerJoin(rooms, eq(rooms.id, beds.roomId))
    .where(eq(beds.id, student.bedId))
    .limit(1);
  return row ?? { roomNumber: '—', bedNumber: '—' };
}

export async function createInvoice(
  db: Tx,
  args: { property: Property; student: Student; period: string; rent: number; rentNote?: string; actorId?: string | null },
) {
  const { property, student, period } = args;
  const seq = await nextSeq(db, property.id, 'invoiceSeq');
  const broughtForward = Math.max(0, await studentOutstanding(db, student.id));
  const [invoice] = await db
    .insert(invoices)
    .values({
      tenantId: property.tenantId,
      propertyId: property.id,
      studentId: student.id,
      number: `INV-${period.replace('-', '')}-${String(seq).padStart(4, '0')}`,
      period,
      dueDate: dueDateFor(period, student.rentDueDay ?? property.rentDueDay),
      total: args.rent,
      broughtForward,
      createdByUserId: args.actorId ?? null,
    })
    .onConflictDoNothing()
    .returning();
  if (!invoice) return null;
  await db.insert(invoiceItems).values({
    invoiceId: invoice.id,
    type: 'rent',
    description: args.rentNote ?? `Rent for ${formatPeriod(period)}`,
    amount: args.rent,
    createdByUserId: args.actorId ?? null,
  });
  return recomputeInvoice(db, invoice.id);
}

/** Safe to run repeatedly: the partial unique index on (student, period) rejects any second invoice. */
export async function generateInvoicesForProperty(db: Db, property: Property, period: string, actorId?: string | null) {
  const rows = await db
    .select()
    .from(students)
    .where(and(eq(students.propertyId, property.id), ne(students.status, 'checked_out'), isNull(students.archivedAt)));
  let created = 0;
  let skipped = 0;
  for (const student of rows) {
    const rent = proratedRent(student.monthlyRent, period, student.joiningDate, null, property.prorationRule as ProrationRule);
    if (rent <= 0) {
      skipped += 1;
      continue;
    }
    const invoice = await db.transaction(async (tx) => {
      const result = await createInvoice(tx, { property, student, period, rent, actorId });
      if (result) {
        await notify(tx, student.userId, {
          tenantId: property.tenantId,
          type: 'invoice_generated',
          title: `Rent invoice for ${formatPeriod(period)}`,
          body: `Your invoice ${result.number} has been generated. Due date: ${result.dueDate}.`,
          link: `/portal/invoices/${result.id}`,
        });
      }
      return result;
    });
    if (invoice) created += 1;
    else skipped += 1;
  }
  return { created, skipped };
}

async function issueReceipt(db: Tx, payment: typeof payments.$inferSelect, approvedAmount: number) {
  const [student] = await db.select().from(students).where(eq(students.id, payment.studentId)).limit(1);
  const [property] = await db.select().from(properties).where(eq(properties.id, payment.propertyId)).limit(1);
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, payment.tenantId)).limit(1);
  const room = await roomLabel(db, student);
  let invoice: typeof invoices.$inferSelect | undefined;
  if (payment.invoiceId) [invoice] = await db.select().from(invoices).where(eq(invoices.id, payment.invoiceId)).limit(1);
  const seq = await nextSeq(db, property.id, 'receiptSeq');
  const [receipt] = await db
    .insert(receipts)
    .values({
      tenantId: payment.tenantId,
      propertyId: payment.propertyId,
      studentId: payment.studentId,
      paymentId: payment.id,
      number: `RCT-${payment.paymentDate.slice(0, 4)}-${String(seq).padStart(5, '0')}`,
      snapshot: {
        pgName: property.name,
        propertyAddress: property.address,
        propertyPhone: property.phone,
        propertyEmail: property.email,
        ownerName: tenant.ownerName,
        studentName: student.name,
        roomNumber: room.roomNumber,
        bedNumber: room.bedNumber,
        paymentDate: payment.paymentDate,
        amount: approvedAmount,
        method: payment.method,
        utr: payment.utr,
        kind: payment.kind,
        invoiceNumber: invoice?.number ?? null,
        invoicePeriod: invoice?.period ?? null,
        outstandingBalance: Math.max(0, await studentOutstanding(db, student.id)),
      },
    })
    .returning();
  return receipt;
}

/**
 * The single path that turns a payment claim into collected money. Rows are locked so two reviewers
 * approving at once cannot push an invoice past its balance.
 */
export async function approvePayment(db: Tx, paymentId: string, tenantId: string, actor: Actor, opts: { approvedAmount?: number; note?: string | null } = {}) {
  const [payment] = await db.select().from(payments).where(and(eq(payments.id, paymentId), eq(payments.tenantId, tenantId))).for('update').limit(1);
  if (!payment) throw notFound('Payment');
  if (payment.status !== 'pending_verification') throw invalid('This payment has already been reviewed');
  const approved = opts.approvedAmount ?? payment.amount;

  let status = 'approved';
  if (payment.kind === 'rent') {
    const [invoice] = await db.select().from(invoices).where(eq(invoices.id, payment.invoiceId!)).for('update').limit(1);
    if (!invoice || invoice.status === 'cancelled') throw invalid('The invoice for this payment has been cancelled');
    const balance = invoice.total - invoice.paid;
    if (approved > balance) {
      throw invalid(`The amount is more than the invoice balance of ${formatINR(balance)}. Approve a lower amount and record the rest as an advance.`);
    }
    if (approved < balance) status = 'partially_paid';
  }

  const [updated] = await db
    .update(payments)
    .set({ status, approvedAmount: approved, reviewedByUserId: actor.id, reviewedAt: new Date() })
    .where(eq(payments.id, payment.id))
    .returning();
  await db.insert(paymentEvents).values({ paymentId: payment.id, action: 'approved', amount: approved, reason: opts.note ?? null, actorUserId: actor.id });
  if (payment.invoiceId) await recomputeInvoice(db, payment.invoiceId);
  const receipt = await issueReceipt(db, updated, approved);

  const [student] = await db.select().from(students).where(eq(students.id, payment.studentId)).limit(1);
  await notify(db, student.userId, {
    tenantId,
    type: 'payment_approved',
    title: 'Payment approved',
    body: `Your payment of ${formatINR(approved)} was approved. Receipt ${receipt.number} is ready.`,
    link: `/portal/receipts/${receipt.id}`,
  });
  await logActivity(db, actor, { action: 'payment.approved', propertyId: payment.propertyId, entityType: 'payment', entityId: payment.id, summary: `Approved ${formatINR(approved)} from ${student.name}` });
  return { payment: updated, receipt };
}

/** Adds a pending row first so owner-recorded money takes the same path as a student's claim. */
export async function recordOwnerPayment(
  db: Tx,
  input: { tenantId: string; propertyId: string; studentId: string; invoiceId?: string | null; kind: string; amount: number; method: string; utr?: string | null; paymentDate: string; notes?: string | null },
  actor: Actor,
) {
  const [pending] = await db
    .insert(payments)
    .values({ ...input, utr: input.utr || null, status: 'pending_verification', submittedByUserId: actor.id })
    .returning();
  await db.insert(paymentEvents).values({ paymentId: pending.id, action: 'recorded', amount: input.amount, actorUserId: actor.id });
  return approvePayment(db, pending.id, input.tenantId, actor);
}

/** Internal transfer from the advance or deposit onto an invoice. No receipt: no new money changed hands. */
export async function applyCredit(db: Tx, args: { student: Student; invoiceId: string; amount: number; method: 'advance_adjustment' | 'deposit_adjustment'; date: string; actor: Actor }) {
  const { student, actor } = args;
  const [row] = await db
    .insert(payments)
    .values({
      tenantId: student.tenantId,
      propertyId: student.propertyId,
      studentId: student.id,
      invoiceId: args.invoiceId,
      kind: 'rent',
      status: 'approved',
      amount: args.amount,
      approvedAmount: args.amount,
      method: args.method,
      paymentDate: args.date,
      submittedByUserId: actor.id,
      reviewedByUserId: actor.id,
      reviewedAt: new Date(),
    })
    .returning();
  await db.insert(paymentEvents).values({ paymentId: row.id, action: args.method, amount: args.amount, actorUserId: actor.id });
  await recomputeInvoice(db, args.invoiceId);
  return row;
}

export async function openInvoicesOldestFirst(db: Tx, studentId: string) {
  const rows = await db.select().from(invoices).where(and(eq(invoices.studentId, studentId), ne(invoices.status, 'cancelled'))).orderBy(asc(invoices.period));
  return rows.filter((row) => row.total > row.paid);
}

/** Applies the property's late fee once per invoice, after the grace period. */
export async function applyLateFees(db: Db, property: Property, today = todayIST(), actorId?: string | null) {
  if (property.lateFeeAmount <= 0) return { applied: 0 };
  const overdue = await db.select().from(invoices).where(and(eq(invoices.propertyId, property.id), eq(invoices.status, 'overdue')));
  let applied = 0;
  for (const invoice of overdue) {
    const days = (Date.parse(today) - Date.parse(invoice.dueDate)) / 86_400_000;
    if (days < property.lateFeeAfterDays) continue;
    const existing = await db.select({ id: invoiceItems.id }).from(invoiceItems).where(and(eq(invoiceItems.invoiceId, invoice.id), eq(invoiceItems.type, 'late_fee'))).limit(1);
    if (existing.length) continue;
    await db.transaction(async (tx) => {
      await tx.insert(invoiceItems).values({ invoiceId: invoice.id, type: 'late_fee', description: 'Late payment fee', amount: property.lateFeeAmount, createdByUserId: actorId ?? null });
      await recomputeInvoice(tx, invoice.id, today);
    });
    applied += 1;
  }
  return { applied };
}
