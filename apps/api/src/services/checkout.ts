import { calculateSettlement, formatDate, occupiedDays, periodOf, proratedRent, type ProrationRule } from '@pg/shared';
import { and, eq, ne } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { allocations, beds, depositTransactions, invoiceItems, invoices, payments, settlements, students, users, sessions, type SettlementStatement } from '../db/schema';
import { invalid } from '../lib/http';
import { logActivity } from '../lib/notify';
import type { Property, Student } from '../lib/context';
import { advanceBalance, applyCredit, createInvoice, depositSummary, openInvoicesOldestFirst, recomputeInvoice } from './billing';

export interface CheckoutInput {
  leavingDate: string;
  charges: { description: string; amount: number }[];
  damages: { description: string; amount: number }[];
  notes?: string | null;
}

type Actor = { id: string; name: string; tenantId: string | null };

const rentBilled = (items: (typeof invoiceItems.$inferSelect)[]) => items.filter((i) => i.type === 'rent').reduce((sum, i) => sum + i.amount, 0);

/** Works out the whole settlement without writing anything; `confirmCheckout` applies the same plan. */
export async function previewCheckout(db: Tx, student: Student, property: Property, input: CheckoutInput) {
  if (student.status === 'checked_out') throw invalid('This student has already checked out');
  if (input.leavingDate < student.joiningDate) throw invalid('Leaving date cannot be before the joining date');

  const finalPeriod = periodOf(input.leavingDate);
  const rule = property.prorationRule as ProrationRule;
  const finalRent = proratedRent(student.monthlyRent, finalPeriod, student.joiningDate, input.leavingDate, rule);
  const all = await db.select().from(invoices).where(and(eq(invoices.studentId, student.id), ne(invoices.status, 'cancelled')));

  const adjustments: { invoiceId: string; amount: number; description: string }[] = [];
  const toCancel: string[] = [];
  let finalInvoiceId: string | null = null;
  const lines: SettlementStatement['invoices'] = [];
  const chargesTotal = input.charges.reduce((sum, c) => sum + c.amount, 0);

  for (const invoice of all) {
    if (invoice.period > finalPeriod && invoice.paid === 0) {
      toCancel.push(invoice.id);
      continue;
    }
    const items = await db.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, invoice.id));
    let total = invoice.total;
    if (invoice.period >= finalPeriod) {
      // Rent is corrected on the leaving month, and removed from any later month that was already paid for.
      const target = invoice.period === finalPeriod ? finalRent : 0;
      const delta = target - rentBilled(items);
      if (delta !== 0) {
        adjustments.push({ invoiceId: invoice.id, amount: delta, description: `Checkout adjustment: left on ${formatDate(input.leavingDate)}` });
        total += delta;
      }
    }
    if (invoice.period === finalPeriod) {
      finalInvoiceId = invoice.id;
      total += chargesTotal;
    }
    lines.push({ number: invoice.number, period: invoice.period, total, paid: invoice.paid, balance: total - invoice.paid });
  }
  if (!finalInvoiceId) {
    lines.push({ number: '(new final invoice)', period: finalPeriod, total: finalRent + chargesTotal, paid: 0, balance: finalRent + chargesTotal });
  }
  lines.sort((a, b) => a.period.localeCompare(b.period));

  const outstanding = lines.reduce((sum, line) => sum + line.balance, 0);
  const deposit = await depositSummary(db, student.id);
  const advance = await advanceBalance(db, student.id);
  const damagesTotal = input.damages.reduce((sum, d) => sum + d.amount, 0);
  const result = calculateSettlement({ outstanding, depositHeld: deposit.held, advanceBalance: advance, damages: damagesTotal });

  const statement: SettlementStatement = {
    leavingDate: input.leavingDate,
    finalPeriod,
    monthlyRent: student.monthlyRent,
    finalRent,
    occupiedDays: occupiedDays(finalPeriod, student.joiningDate, input.leavingDate),
    prorationRule: rule,
    charges: input.charges,
    damages: input.damages,
    invoices: lines,
    outstanding,
    depositHeld: deposit.held,
    advanceBalance: advance,
    advanceUsed: result.advanceUsed,
    depositUsedForDues: result.depositUsedForDues,
    refundable: result.refundable,
    amountDue: result.amountDue,
  };
  return { statement, plan: { adjustments, toCancel, finalInvoiceId, finalPeriod, finalRent, damagesTotal } };
}

export async function confirmCheckout(db: Tx, student: Student, property: Property, input: CheckoutInput, actor: Actor) {
  const pending = await db.select({ id: payments.id }).from(payments).where(and(eq(payments.studentId, student.id), eq(payments.status, 'pending_verification'))).limit(1);
  if (pending.length) throw invalid('This student has a payment waiting for verification. Approve or reject it before checkout.');

  const { statement, plan } = await previewCheckout(db, student, property, input);

  for (const invoiceId of plan.toCancel) {
    await db.update(invoices).set({ status: 'cancelled', cancelReason: 'Student checked out before this month', cancelledAt: new Date() }).where(eq(invoices.id, invoiceId));
  }
  for (const adjustment of plan.adjustments) {
    await db.insert(invoiceItems).values({ invoiceId: adjustment.invoiceId, type: 'other', description: adjustment.description, amount: adjustment.amount, createdByUserId: actor.id });
    await recomputeInvoice(db, adjustment.invoiceId);
  }
  let finalInvoiceId = plan.finalInvoiceId;
  if (!finalInvoiceId) {
    const created = await createInvoice(db, { property, student, period: plan.finalPeriod, rent: plan.finalRent, rentNote: `Final rent to ${formatDate(input.leavingDate)}`, actorId: actor.id });
    finalInvoiceId = created!.id;
  }
  for (const charge of input.charges) {
    await db.insert(invoiceItems).values({ invoiceId: finalInvoiceId, type: 'other', description: charge.description, amount: charge.amount, createdByUserId: actor.id });
  }
  await recomputeInvoice(db, finalInvoiceId);

  // Damages come off the deposit; anything the deposit cannot cover stays collectable on the final invoice.
  const damageFromDeposit = Math.min(plan.damagesTotal, statement.depositHeld);
  let damageLeft = damageFromDeposit;
  for (const damage of input.damages) {
    const amount = Math.min(damage.amount, damageLeft);
    if (amount > 0) {
      await db.insert(depositTransactions).values({
        tenantId: student.tenantId, propertyId: student.propertyId, studentId: student.id,
        type: 'damage', amount, date: input.leavingDate, description: damage.description, createdByUserId: actor.id,
      });
      damageLeft -= amount;
    }
  }
  const shortfall = plan.damagesTotal - damageFromDeposit;
  if (shortfall > 0) {
    await db.insert(invoiceItems).values({ invoiceId: finalInvoiceId, type: 'other', description: 'Damages not covered by the deposit', amount: shortfall, createdByUserId: actor.id });
    await recomputeInvoice(db, finalInvoiceId);
  }

  let advanceLeft = statement.advanceUsed;
  let depositLeft = statement.depositUsedForDues;
  for (const invoice of await openInvoicesOldestFirst(db, student.id)) {
    let balance = invoice.total - invoice.paid;
    const fromAdvance = Math.min(balance, advanceLeft);
    if (fromAdvance > 0) {
      await applyCredit(db, { student, invoiceId: invoice.id, amount: fromAdvance, method: 'advance_adjustment', date: input.leavingDate, actor });
      advanceLeft -= fromAdvance;
      balance -= fromAdvance;
    }
    const fromDeposit = Math.min(balance, depositLeft);
    if (fromDeposit > 0) {
      await applyCredit(db, { student, invoiceId: invoice.id, amount: fromDeposit, method: 'deposit_adjustment', date: input.leavingDate, actor });
      depositLeft -= fromDeposit;
    }
  }
  if (statement.depositUsedForDues > 0) {
    await db.insert(depositTransactions).values({
      tenantId: student.tenantId, propertyId: student.propertyId, studentId: student.id,
      type: 'outstanding_adjustment', amount: statement.depositUsedForDues, date: input.leavingDate,
      description: 'Adjusted against unpaid invoices at checkout', createdByUserId: actor.id,
    });
  }

  if (student.bedId) {
    await db.update(beds).set({ status: 'vacant' }).where(eq(beds.id, student.bedId));
    await db.update(allocations).set({ toDate: input.leavingDate }).where(and(eq(allocations.studentId, student.id), eq(allocations.bedId, student.bedId)));
  }
  await db.update(students).set({ status: 'checked_out', leavingDate: input.leavingDate, expectedCheckoutDate: null, bedId: null, archivedAt: new Date() }).where(eq(students.id, student.id));
  await db.update(users).set({ active: false }).where(eq(users.id, student.userId));
  await db.delete(sessions).where(eq(sessions.userId, student.userId));

  const [settlement] = await db
    .insert(settlements)
    .values({ tenantId: student.tenantId, propertyId: student.propertyId, studentId: student.id, leavingDate: input.leavingDate, statement, notes: input.notes ?? null, createdByUserId: actor.id })
    .returning();
  await logActivity(db, actor, { action: 'student.checked_out', propertyId: student.propertyId, entityType: 'student', entityId: student.id, summary: `${student.name} checked out on ${formatDate(input.leavingDate)}` });
  return settlement;
}
