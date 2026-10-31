import {
  formatINR,
  applyAdvanceSchema,
  approvePaymentSchema,
  COLLECTED_PAYMENT_STATUSES,
  formatDate,
  formatPeriod,
  generateInvoicesSchema,
  INVOICE_ITEM_LABELS,
  invoiceItemSchema,
  optionalReasonSchema,
  ownerPaymentSchema,
  PAYMENT_KIND_LABELS,
  PAYMENT_METHOD_LABELS,
  reasonSchema,
  todayIST,
  type InvoiceItemType,
  type PaymentKind,
} from '@pg/shared';
import { and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { invoiceItems, invoices, paymentEvents, payments, properties, receipts, students, users, beds, rooms, type ReceiptSnapshot } from '../db/schema';
import { allowedPropertyIds, currentStudent, inProperties, loadProperty, loadStudent, requirePerm, requireRole, router, scopedPropertyIds, tenantId, type Ctx } from '../lib/context';
import { pdfResponse, renderPdf, rs } from '../lib/documents';
import { conflict, invalid, isUniqueViolation, notFound, pageOf, parseBody } from '../lib/http';
import { logActivity, notify } from '../lib/notify';
import { advanceBalance, applyCredit, applyLateFees, approvePayment, generateInvoicesForProperty, recomputeInvoice, recordOwnerPayment, studentOutstanding, syncOverdue } from '../services/billing';

const r = router();
const staffOnly = requireRole('owner', 'staff');

// --- Invoices -------------------------------------------------------------------------------------

r.get('/invoices', staffOnly, async (c) => {
  const ids = await scopedPropertyIds(c);
  const db = c.get('db');
  await syncOverdue(db, todayIST(), tenantId(c));
  const { limit, offset, page } = pageOf(c);
  const status = c.req.query('status');
  const q = c.req.query('q')?.trim();
  const where = and(
    inProperties(invoices.propertyId, ids),
    status === 'open' ? inArray(invoices.status, ['unpaid', 'partial', 'overdue']) : status ? eq(invoices.status, status) : undefined,
    c.req.query('period') ? eq(invoices.period, c.req.query('period')!) : undefined,
    c.req.query('studentId') ? eq(invoices.studentId, c.req.query('studentId')!) : undefined,
    q ? or(ilike(students.name, `%${q}%`), ilike(invoices.number, `%${q}%`)) : undefined,
  );
  const rows = await db
    .select({ invoice: invoices, studentName: students.name, roomNumber: rooms.number })
    .from(invoices)
    .innerJoin(students, eq(students.id, invoices.studentId))
    .leftJoin(beds, eq(beds.id, students.bedId))
    .leftJoin(rooms, eq(rooms.id, beds.roomId))
    .where(where)
    .orderBy(desc(invoices.period), asc(students.name))
    .limit(limit)
    .offset(offset);
  const [totals] = await db
    .select({ n: sql<string>`count(*)`, total: sql<string>`coalesce(sum(${invoices.total}), 0)`, paid: sql<string>`coalesce(sum(${invoices.paid}), 0)` })
    .from(invoices)
    .innerJoin(students, eq(students.id, invoices.studentId))
    .where(where);
  return c.json({
    invoices: rows.map((row) => ({ ...row.invoice, studentName: row.studentName, roomNumber: row.roomNumber })),
    total: Number(totals.n),
    sum: { total: Number(totals.total), paid: Number(totals.paid) },
    page,
  });
});

r.post('/invoices/generate', staffOnly, requirePerm('rent'), async (c) => {
  const input = await parseBody(c, generateInvoicesSchema);
  const property = await loadProperty(c, input.propertyId);
  const db = c.get('db');
  const result = await generateInvoicesForProperty(db, property, input.period, c.get('user').id);
  await logActivity(db, c.get('user'), { action: 'invoices.generated', propertyId: property.id, summary: `Generated ${result.created} invoices for ${formatPeriod(input.period)}` });
  return c.json(result);
});

r.post('/invoices/apply-late-fees', staffOnly, requirePerm('rent'), async (c) => {
  const { propertyId } = await parseBody(c, generateInvoicesSchema.pick({ propertyId: true }));
  const property = await loadProperty(c, propertyId);
  const db = c.get('db');
  await syncOverdue(db, todayIST(), tenantId(c));
  return c.json(await applyLateFees(db, property, todayIST(), c.get('user').id));
});

async function loadInvoice(c: Ctx, id: string) {
  const user = c.get('user');
  const [invoice] = await c.get('db').select().from(invoices).where(and(eq(invoices.id, id), eq(invoices.tenantId, user.tenantId!))).limit(1);
  if (!invoice) throw notFound('Invoice');
  if (user.role === 'student') {
    const me = await currentStudent(c);
    if (invoice.studentId !== me.id) throw notFound('Invoice');
  } else if (!(await allowedPropertyIds(c)).includes(invoice.propertyId)) {
    throw notFound('Invoice');
  }
  return invoice;
}

r.get('/invoices/:id', async (c) => {
  const invoice = await loadInvoice(c, c.req.param('id'));
  const db = c.get('db');
  await syncOverdue(db, todayIST(), invoice.tenantId);
  const [items, paymentRows, [student], [property]] = await Promise.all([
    db.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, invoice.id)).orderBy(asc(invoiceItems.createdAt)),
    db.select().from(payments).where(eq(payments.invoiceId, invoice.id)).orderBy(desc(payments.createdAt)),
    db.select().from(students).where(eq(students.id, invoice.studentId)).limit(1),
    db.select().from(properties).where(eq(properties.id, invoice.propertyId)).limit(1),
  ]);
  const [fresh] = await db.select().from(invoices).where(eq(invoices.id, invoice.id)).limit(1);
  return c.json({
    invoice: fresh,
    items,
    payments: paymentRows,
    student: { id: student.id, name: student.name, phone: student.phone },
    property: {
      id: property.id, name: property.name, address: property.address,
      upiId: property.upiId, upiQrFileId: property.upiQrFileId, upiAccountHolder: property.upiAccountHolder,
      paymentInstructions: property.paymentInstructions, paymentSubmissionsEnabled: property.paymentSubmissionsEnabled,
    },
  });
});

r.post('/invoices/:id/items', staffOnly, requirePerm('rent'), async (c) => {
  const invoice = await loadInvoice(c, c.req.param('id'));
  if (invoice.status === 'cancelled') throw invalid('This invoice has been cancelled');
  const input = await parseBody(c, invoiceItemSchema);
  const db = c.get('db');
  const amount = input.type === 'discount' ? -input.amount : input.amount;
  if (input.type === 'discount' && invoice.total - input.amount < invoice.paid) {
    throw invalid('The discount is larger than the unpaid balance on this invoice');
  }
  const updated = await db.transaction(async (tx) => {
    await tx.insert(invoiceItems).values({ invoiceId: invoice.id, type: input.type, description: input.description || INVOICE_ITEM_LABELS[input.type as InvoiceItemType], amount, createdByUserId: c.get('user').id });
    await logActivity(tx, c.get('user'), { action: 'invoice.item_added', propertyId: invoice.propertyId, entityType: 'invoice', entityId: invoice.id, summary: `${INVOICE_ITEM_LABELS[input.type as InvoiceItemType]} of ${formatINR(input.amount)} on ${invoice.number}` });
    return recomputeInvoice(tx, invoice.id);
  });
  return c.json({ invoice: updated }, 201);
});

r.delete('/invoices/:id/items/:itemId', staffOnly, requirePerm('rent'), async (c) => {
  const invoice = await loadInvoice(c, c.req.param('id'));
  if (invoice.status === 'cancelled') throw invalid('This invoice has been cancelled');
  const db = c.get('db');
  const [item] = await db.select().from(invoiceItems).where(and(eq(invoiceItems.id, c.req.param('itemId')), eq(invoiceItems.invoiceId, invoice.id))).limit(1);
  if (!item) throw notFound('Charge');
  if (item.type === 'rent') throw invalid('The rent line cannot be removed. Cancel the invoice instead.');
  if (invoice.total - item.amount < invoice.paid) throw invalid('Removing this would leave the invoice below what has already been paid');
  const updated = await db.transaction(async (tx) => {
    await tx.delete(invoiceItems).where(eq(invoiceItems.id, item.id));
    return recomputeInvoice(tx, invoice.id);
  });
  return c.json({ invoice: updated });
});

r.post('/invoices/:id/cancel', staffOnly, requirePerm('rent'), async (c) => {
  const invoice = await loadInvoice(c, c.req.param('id'));
  const { reason } = await parseBody(c, reasonSchema);
  if (invoice.status === 'cancelled') throw invalid('This invoice is already cancelled');
  const db = c.get('db');
  const live = await db.select({ id: payments.id }).from(payments).where(and(eq(payments.invoiceId, invoice.id), inArray(payments.status, [...COLLECTED_PAYMENT_STATUSES, 'pending_verification']))).limit(1);
  if (live.length) throw invalid('This invoice has payments against it. Reverse or reject them first.');
  await db.transaction(async (tx) => {
    await tx.update(invoices).set({ status: 'cancelled', cancelReason: reason, cancelledAt: new Date() }).where(eq(invoices.id, invoice.id));
    await logActivity(tx, c.get('user'), { action: 'invoice.cancelled', propertyId: invoice.propertyId, entityType: 'invoice', entityId: invoice.id, summary: `Cancelled ${invoice.number}: ${reason}` });
  });
  return c.json({ ok: true });
});

r.post('/invoices/:id/apply-advance', staffOnly, requirePerm('payments'), async (c) => {
  const invoice = await loadInvoice(c, c.req.param('id'));
  if (invoice.status === 'cancelled') throw invalid('This invoice has been cancelled');
  const { amount } = await parseBody(c, applyAdvanceSchema);
  const student = await loadStudent(c, invoice.studentId);
  const db = c.get('db');
  const updated = await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(invoices).where(eq(invoices.id, invoice.id)).for('update').limit(1);
    if (amount > locked.total - locked.paid) throw invalid('The amount is more than the invoice balance');
    if (amount > (await advanceBalance(tx, student.id))) throw invalid('The amount is more than the advance balance');
    await applyCredit(tx, { student, invoiceId: invoice.id, amount, method: 'advance_adjustment', date: todayIST(), actor: c.get('user') });
    await logActivity(tx, c.get('user'), { action: 'advance.applied', propertyId: invoice.propertyId, entityType: 'invoice', entityId: invoice.id, summary: `Applied ${formatINR(amount)} of ${student.name}'s advance to ${invoice.number}` });
    return recomputeInvoice(tx, invoice.id);
  });
  return c.json({ invoice: updated });
});

r.get('/invoices/:id/statement.pdf', async (c) => {
  const invoice = await loadInvoice(c, c.req.param('id'));
  const db = c.get('db');
  const [items, [student], [property]] = await Promise.all([
    db.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, invoice.id)).orderBy(asc(invoiceItems.createdAt)),
    db.select().from(students).where(eq(students.id, invoice.studentId)).limit(1),
    db.select().from(properties).where(eq(properties.id, invoice.propertyId)).limit(1),
  ]);
  const pdf = await renderPdf({
    title: `Rent statement: ${formatPeriod(invoice.period)}`,
    subtitle: `${property.name}, ${property.address}`,
    sections: [{ rows: [['Invoice', invoice.number], ['Student', student.name], ['Due date', formatDate(invoice.dueDate)], ['Status', invoice.status.replace('_', ' ')]] }],
    tables: [{
      columns: [{ label: 'Item', width: 3 }, { label: 'Amount', align: 'right' }],
      rows: [
        ...items.map((i) => [i.description ?? INVOICE_ITEM_LABELS[i.type as InvoiceItemType] ?? i.type, rs(i.amount)]),
        ['Total', rs(invoice.total)],
        ['Paid', rs(invoice.paid)],
      ],
    }],
    highlight: { label: 'Balance on this invoice', value: rs(Math.max(0, invoice.total - invoice.paid)) },
    footer: invoice.broughtForward > 0 ? `Unpaid from earlier invoices when this was issued: ${rs(invoice.broughtForward)}. Those invoices stay open and are billed separately.` : undefined,
  });
  return pdfResponse(pdf, `${invoice.number}.pdf`);
});

r.get('/students/:id/rent-history', staffOnly, async (c) => {
  const student = await loadStudent(c, c.req.param('id'));
  const db = c.get('db');
  const rows = await db.select().from(invoices).where(eq(invoices.studentId, student.id)).orderBy(desc(invoices.period));
  return c.json({ invoices: rows, outstanding: await studentOutstanding(db, student.id), advanceBalance: await advanceBalance(db, student.id) });
});

// --- Payments -------------------------------------------------------------------------------------

r.get('/payments', staffOnly, async (c) => {
  const ids = await scopedPropertyIds(c);
  const db = c.get('db');
  const { limit, offset, page } = pageOf(c);
  const status = c.req.query('status');
  const kind = c.req.query('kind');
  const q = c.req.query('q')?.trim();
  const where = and(
    inProperties(payments.propertyId, ids),
    status ? eq(payments.status, status) : undefined,
    kind ? eq(payments.kind, kind) : undefined,
    c.req.query('studentId') ? eq(payments.studentId, c.req.query('studentId')!) : undefined,
    q ? or(ilike(students.name, `%${q}%`), ilike(payments.utr, `%${q}%`)) : undefined,
  );
  const rows = await db
    .select({ payment: payments, studentName: students.name, invoiceNumber: invoices.number, invoicePeriod: invoices.period, propertyName: properties.name })
    .from(payments)
    .innerJoin(students, eq(students.id, payments.studentId))
    .innerJoin(properties, eq(properties.id, payments.propertyId))
    .leftJoin(invoices, eq(invoices.id, payments.invoiceId))
    .where(where)
    .orderBy(desc(payments.createdAt))
    .limit(limit)
    .offset(offset);
  return c.json({ payments: rows.map((row) => ({ ...row.payment, studentName: row.studentName, invoiceNumber: row.invoiceNumber, invoicePeriod: row.invoicePeriod, propertyName: row.propertyName })), page });
});

// Advance payments are listed apart from rent, with what is still unapplied per student.
r.get('/payments/advances', staffOnly, async (c) => {
  const ids = await scopedPropertyIds(c);
  const db = c.get('db');
  const rows = await db
    .select({ payment: payments, studentName: students.name, studentStatus: students.status, propertyName: properties.name })
    .from(payments)
    .innerJoin(students, eq(students.id, payments.studentId))
    .innerJoin(properties, eq(properties.id, payments.propertyId))
    .where(and(inProperties(payments.propertyId, ids), eq(payments.kind, 'advance')))
    .orderBy(desc(payments.paymentDate));
  const balances = new Map<string, number>();
  for (const row of rows) {
    if (row.studentStatus !== 'checked_out' && !balances.has(row.payment.studentId)) {
      balances.set(row.payment.studentId, await advanceBalance(db, row.payment.studentId));
    }
  }
  return c.json({
    advances: rows.map((row) => ({ ...row.payment, studentName: row.studentName, propertyName: row.propertyName, studentBalance: balances.get(row.payment.studentId) ?? 0 })),
    totalHeld: [...balances.values()].reduce((sum, v) => sum + v, 0),
  });
});

async function loadPayment(c: Ctx, id: string) {
  const [payment] = await c.get('db').select().from(payments).where(and(eq(payments.id, id), eq(payments.tenantId, tenantId(c)))).limit(1);
  if (!payment || !(await allowedPropertyIds(c)).includes(payment.propertyId)) throw notFound('Payment');
  return payment;
}

r.get('/payments/:id', staffOnly, async (c) => {
  const payment = await loadPayment(c, c.req.param('id'));
  const db = c.get('db');
  const [student] = await db.select().from(students).where(eq(students.id, payment.studentId)).limit(1);
  const [invoice] = payment.invoiceId ? await db.select().from(invoices).where(eq(invoices.id, payment.invoiceId)).limit(1) : [null];
  const events = await db
    .select({ id: paymentEvents.id, action: paymentEvents.action, amount: paymentEvents.amount, reason: paymentEvents.reason, createdAt: paymentEvents.createdAt, actorName: users.name })
    .from(paymentEvents)
    .leftJoin(users, eq(users.id, paymentEvents.actorUserId))
    .where(eq(paymentEvents.paymentId, payment.id))
    .orderBy(asc(paymentEvents.createdAt));
  const [receipt] = await db.select({ id: receipts.id, number: receipts.number, voidedAt: receipts.voidedAt }).from(receipts).where(eq(receipts.paymentId, payment.id)).limit(1);
  // Same UTR on an already-reviewed payment is worth the reviewer's attention.
  const sameUtr = payment.utr
    ? (await db.select({ id: payments.id, status: payments.status }).from(payments).where(and(eq(payments.tenantId, payment.tenantId), eq(payments.utr, payment.utr)))).filter((p) => p.id !== payment.id)
    : [];
  const room = student.bedId ? (await db.select({ roomNumber: rooms.number, bedNumber: beds.number }).from(beds).innerJoin(rooms, eq(rooms.id, beds.roomId)).where(eq(beds.id, student.bedId)).limit(1))[0] : null;
  return c.json({ payment, student: { id: student.id, name: student.name, phone: student.phone, ...room }, invoice, events, receipt: receipt ?? null, sameUtr });
});

r.post('/payments', staffOnly, requirePerm('payments'), async (c) => {
  const input = await parseBody(c, ownerPaymentSchema);
  const student = await loadStudent(c, input.studentId);
  const db = c.get('db');
  if (input.kind === 'rent') {
    const invoice = await loadInvoice(c, input.invoiceId!);
    if (invoice.studentId !== student.id) throw invalid('This invoice belongs to another student');
  }
  try {
    const result = await db.transaction((tx) =>
      recordOwnerPayment(tx, {
        tenantId: student.tenantId, propertyId: student.propertyId, studentId: student.id,
        invoiceId: input.kind === 'rent' ? input.invoiceId : null,
        kind: input.kind, amount: input.amount, method: input.method, utr: input.utr, paymentDate: input.paymentDate, notes: input.notes,
      }, c.get('user')),
    );
    return c.json(result, 201);
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict('A payment with this UTR/reference number already exists');
    throw error;
  }
});

r.post('/payments/:id/approve', staffOnly, requirePerm('payments'), async (c) => {
  await loadPayment(c, c.req.param('id'));
  const input = await parseBody(c, approvePaymentSchema);
  const result = await c.get('db').transaction((tx) => approvePayment(tx, c.req.param('id'), tenantId(c), c.get('user'), input));
  return c.json(result);
});

r.post('/payments/:id/reject', staffOnly, requirePerm('payments'), async (c) => {
  const payment = await loadPayment(c, c.req.param('id'));
  const { reason } = await parseBody(c, reasonSchema);
  if (payment.status !== 'pending_verification') throw invalid('This payment has already been reviewed');
  const db = c.get('db');
  const actor = c.get('user');
  await db.transaction(async (tx) => {
    await tx.update(payments).set({ status: 'rejected', rejectionReason: reason, reviewedByUserId: actor.id, reviewedAt: new Date() }).where(eq(payments.id, payment.id));
    await tx.insert(paymentEvents).values({ paymentId: payment.id, action: 'rejected', amount: payment.amount, reason, actorUserId: actor.id });
    const [student] = await tx.select().from(students).where(eq(students.id, payment.studentId)).limit(1);
    await notify(tx, student.userId, { tenantId: payment.tenantId, type: 'payment_rejected', title: 'Payment rejected', body: `Your payment of ${formatINR(payment.amount)} was rejected: ${reason}`, link: '/portal/payments' });
    await logActivity(tx, actor, { action: 'payment.rejected', propertyId: payment.propertyId, entityType: 'payment', entityId: payment.id, summary: `Rejected ${formatINR(payment.amount)} from ${student.name}: ${reason}` });
  });
  return c.json({ ok: true });
});

/** Undoes collected money: money wrongly approved (reversed) or handed back (refunded). */
async function undoPayment(c: Ctx, status: 'reversed' | 'refunded', reason?: string | null) {
  const payment = await loadPayment(c, c.req.param('id')!);
  if (!COLLECTED_PAYMENT_STATUSES.includes(payment.status as never)) throw invalid('Only an approved payment can be changed this way');
  if (payment.method.endsWith('_adjustment')) throw invalid('This is an internal adjustment and cannot be changed');
  if (payment.kind === 'deposit' && status === 'refunded') throw invalid('Refund deposits from the student\'s deposit page, so deductions stay on record');
  const db = c.get('db');
  const actor = c.get('user');
  await db.transaction(async (tx) => {
    if (payment.kind === 'advance' && (await advanceBalance(tx, payment.studentId)) < (payment.approvedAmount ?? 0)) {
      throw invalid('Part of this advance has already been applied to invoices');
    }
    await tx.update(payments).set({ status }).where(eq(payments.id, payment.id));
    await tx.insert(paymentEvents).values({ paymentId: payment.id, action: status, amount: payment.approvedAmount, reason: reason ?? null, actorUserId: actor.id });
    if (payment.invoiceId) await recomputeInvoice(tx, payment.invoiceId);
    await tx.update(receipts).set({ voidedAt: new Date(), voidReason: reason ?? status }).where(eq(receipts.paymentId, payment.id));
    const [student] = await tx.select().from(students).where(eq(students.id, payment.studentId)).limit(1);
    await notify(tx, student.userId, { tenantId: payment.tenantId, type: `payment_${status}`, title: `Payment ${status}`, body: `Your payment of ${formatINR((payment.approvedAmount ?? 0))} was ${status}.${reason ? ` ${reason}` : ''}`, link: '/portal/payments' });
    await logActivity(tx, actor, { action: `payment.${status}`, propertyId: payment.propertyId, entityType: 'payment', entityId: payment.id, summary: `${status === 'reversed' ? 'Reversed' : 'Refunded'} ${formatINR((payment.approvedAmount ?? 0))} from ${student.name}` });
  });
  return c.json({ ok: true });
}

r.post('/payments/:id/reverse', staffOnly, requirePerm('payments'), async (c) => undoPayment(c, 'reversed', (await parseBody(c, reasonSchema)).reason));
r.post('/payments/:id/refund', staffOnly, requirePerm('payments'), async (c) => undoPayment(c, 'refunded', (await parseBody(c, optionalReasonSchema)).reason));

// --- Receipts -------------------------------------------------------------------------------------

r.get('/receipts', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  const { limit, offset } = pageOf(c);
  const q = c.req.query('q')?.trim();
  const ownerScope = user.role === 'student'
    ? eq(receipts.studentId, (await currentStudent(c)).id)
    : inProperties(receipts.propertyId, await scopedPropertyIds(c));
  const rows = await db
    .select({ receipt: receipts, studentName: students.name })
    .from(receipts)
    .innerJoin(students, eq(students.id, receipts.studentId))
    .where(and(eq(receipts.tenantId, user.tenantId!), ownerScope, q ? or(ilike(receipts.number, `%${q}%`), ilike(students.name, `%${q}%`)) : undefined))
    .orderBy(desc(receipts.createdAt))
    .limit(limit)
    .offset(offset);
  return c.json({ receipts: rows.map((row) => ({ ...row.receipt, studentName: row.studentName })) });
});

async function loadReceipt(c: Ctx, id: string) {
  const user = c.get('user');
  const [receipt] = await c.get('db').select().from(receipts).where(and(eq(receipts.id, id), eq(receipts.tenantId, user.tenantId!))).limit(1);
  if (!receipt) throw notFound('Receipt');
  if (user.role === 'student') {
    if ((await currentStudent(c)).id !== receipt.studentId) throw notFound('Receipt');
  } else if (!(await allowedPropertyIds(c)).includes(receipt.propertyId)) {
    throw notFound('Receipt');
  }
  return receipt;
}

r.get('/receipts/:id', async (c) => c.json({ receipt: await loadReceipt(c, c.req.param('id')) }));

export function receiptDoc(number: string, s: ReceiptSnapshot, voided: boolean) {
  return renderPdf({
    title: voided ? 'Payment receipt (VOID)' : 'Payment receipt',
    subtitle: s.pgName,
    headerLines: [s.propertyAddress, [s.propertyPhone, s.propertyEmail].filter(Boolean).join('  |  ')],
    sections: [
      { rows: [['Receipt number', number], ['Payment date', formatDate(s.paymentDate)], ['Student', s.studentName], ['Room', `${s.roomNumber} (Bed ${s.bedNumber})`]] },
      { heading: 'Payment', rows: [
        ['Towards', s.invoicePeriod ? `${PAYMENT_KIND_LABELS[s.kind as PaymentKind]} for ${formatPeriod(s.invoicePeriod)}` : PAYMENT_KIND_LABELS[s.kind as PaymentKind]],
        ...(s.invoiceNumber ? [['Invoice', s.invoiceNumber] as [string, string]] : []),
        ['Payment method', PAYMENT_METHOD_LABELS[s.method] ?? s.method],
        ['UTR / reference', s.utr ?? '—'],
        ['Outstanding balance after this payment', rs(s.outstandingBalance)],
      ] },
      { heading: 'Issued by', rows: [['Owner', s.ownerName], ['Property', s.pgName]] },
    ],
    highlight: { label: 'Amount received', value: rs(s.amount) },
    footer: voided ? 'This receipt is void because the payment was reversed or refunded.' : 'Generated digitally by PG Manager after the owner confirmed this payment.',
  });
}

r.get('/receipts/:id/pdf', async (c) => {
  const receipt = await loadReceipt(c, c.req.param('id'));
  return pdfResponse(await receiptDoc(receipt.number, receipt.snapshot, !!receipt.voidedAt), `${receipt.number}.pdf`);
});

export default r;
