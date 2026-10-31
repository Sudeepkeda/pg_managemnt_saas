import {
  formatINR,
  addDays,
  allocateSchema,
  checkoutSchema,
  DEPOSIT_TX_LABELS,
  depositTxSchema,
  formatDate,
  formatPeriod,
  noticeSchema,
  PAYMENT_METHOD_LABELS,
  STUDENT_STATUS_LABELS,
  studentEditSchema,
  studentQuickSchema,
  todayIST,
  type DepositTxType,
  type StudentStatus,
} from '@pg/shared';
import { and, asc, count, desc, eq, ilike, inArray, ne, or } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { activityLog, allocations, beds, complaints, depositTransactions, invitations, invoices, payments, properties, receipts, rooms, sessions, settlements, students, users } from '../db/schema';
import { env } from '../env';
import { allowedPropertyIds, inProperties, loadProperty, loadStudent, publicStudent, requirePerm, requireRole, router, scopedPropertyIds, tenantId, type Ctx, type Student } from '../lib/context';
import { decrypt, encrypt, randomToken, sha256 } from '../lib/crypto';
import { exportResponse, pdfResponse, renderPdf, rs } from '../lib/documents';
import { conflict, invalid, isUniqueViolation, notFound, pageOf, parseBody } from '../lib/http';
import { logActivity, notify } from '../lib/notify';
import { sendSmsBestEffort } from '../lib/sms';
import { advanceBalance, depositSummary, roomLabel, studentOutstanding } from '../services/billing';
import { confirmCheckout, previewCheckout } from '../services/checkout';

const r = router();
const staffOnly = requireRole('owner', 'staff');
// These routers share the /api prefix with routes students may use, so the guard is per path rather than '*'.
for (const path of ['/students', '/students/*', '/deposits', '/activity']) r.use(path, staffOnly);

const inviteUrl = (token: string) => `${env.webUrl}/invite/${token}`;

/** Replaces any earlier link, so only the most recently sent invitation works. */
async function createInvitation(tx: Tx, student: Student) {
  const token = randomToken();
  await tx.update(invitations).set({ revokedAt: new Date() }).where(eq(invitations.studentId, student.id));
  await tx.insert(invitations).values({
    tenantId: student.tenantId,
    studentId: student.id,
    tokenHash: sha256(token),
    tokenEnc: encrypt(token),
    expiresAt: new Date(`${addDays(todayIST(), 14)}T23:59:59+05:30`),
  });
  await notify(tx, student.userId, { tenantId: student.tenantId, type: 'student_invitation', title: 'Welcome to your PG', body: 'Please verify your phone number and complete your profile.', link: '/portal/profile' });
  return token;
}

async function allocationHistoryRow(tx: Tx, student: Student, bedId: string, fromDate: string, reason: string, note?: string | null) {
  const [row] = await tx
    .select({ roomNumber: rooms.number, bedNumber: beds.number })
    .from(beds).innerJoin(rooms, eq(rooms.id, beds.roomId)).where(eq(beds.id, bedId)).limit(1);
  await tx.insert(allocations).values({ tenantId: student.tenantId, propertyId: student.propertyId, studentId: student.id, bedId, roomNumber: row.roomNumber, bedNumber: row.bedNumber, fromDate, reason, note: note ?? null });
}

r.get('/students', async (c) => {
  const ids = await scopedPropertyIds(c);
  const db = c.get('db');
  const { limit, offset, page } = pageOf(c);
  const q = c.req.query('q')?.trim();
  const status = c.req.query('status');
  const where = and(
    inProperties(students.propertyId, ids),
    status ? eq(students.status, status) : c.req.query('includeCheckedOut') === 'true' ? undefined : ne(students.status, 'checked_out'),
    q ? or(ilike(students.name, `%${q}%`), ilike(students.phone, `%${q}%`), ilike(rooms.number, `%${q}%`)) : undefined,
    c.req.query('roomId') ? eq(rooms.id, c.req.query('roomId')!) : undefined,
  );
  const rows = await db
    .select({ student: students, roomNumber: rooms.number, bedNumber: beds.number, propertyName: properties.name })
    .from(students)
    .innerJoin(properties, eq(properties.id, students.propertyId))
    .leftJoin(beds, eq(beds.id, students.bedId))
    .leftJoin(rooms, eq(rooms.id, beds.roomId))
    .where(where)
    .orderBy(asc(students.name))
    .limit(limit)
    .offset(offset);
  const [{ total }] = await db.select({ total: count() }).from(students).leftJoin(beds, eq(beds.id, students.bedId)).leftJoin(rooms, eq(rooms.id, beds.roomId)).where(where);
  return c.json({
    students: rows.map((row) => ({ ...publicStudent(row.student), roomNumber: row.roomNumber, bedNumber: row.bedNumber, propertyName: row.propertyName })),
    total,
    page,
  });
});

r.get('/students/export', requirePerm('students'), async (c) => {
  const ids = await scopedPropertyIds(c);
  const rows = await c.get('db')
    .select({ student: students, roomNumber: rooms.number, bedNumber: beds.number, propertyName: properties.name })
    .from(students)
    .innerJoin(properties, eq(properties.id, students.propertyId))
    .leftJoin(beds, eq(beds.id, students.bedId))
    .leftJoin(rooms, eq(rooms.id, beds.roomId))
    .where(inProperties(students.propertyId, ids))
    .orderBy(asc(students.name));
  return exportResponse(c.req.query('format') ?? 'csv', {
    title: 'Students',
    columns: [
      { label: 'Name', key: 'name' }, { label: 'Phone', key: 'phone' }, { label: 'PG', key: 'propertyName' }, { label: 'Room', key: 'roomNumber' }, { label: 'Bed', key: 'bedNumber' },
      { label: 'Joining date', key: 'joiningDate' }, { label: 'Leaving date', key: 'leavingDate' }, { label: 'Monthly rent', key: 'monthlyRent', money: true }, { label: 'Status', key: 'statusLabel' },
      { label: 'Institution', key: 'institution' }, { label: 'City', key: 'city' }, { label: 'Guardian', key: 'guardianName' }, { label: 'Guardian phone', key: 'guardianPhone' },
    ],
    // Identity numbers are never exported.
    rows: rows.map((row) => ({ ...row.student, roomNumber: row.roomNumber, bedNumber: row.bedNumber, propertyName: row.propertyName, statusLabel: STUDENT_STATUS_LABELS[row.student.status as StudentStatus] })),
  });
});

// Check-in: quick registration by the owner.
r.post('/students', requirePerm('students'), async (c) => {
  const input = await parseBody(c, studentQuickSchema);
  const property = await loadProperty(c, input.propertyId);
  const db = c.get('db');
  const actor = c.get('user');
  try {
    const result = await db.transaction(async (tx) => {
      const [bed] = await tx.select().from(beds).where(and(eq(beds.id, input.bedId), eq(beds.propertyId, property.id))).for('update').limit(1);
      if (!bed) throw notFound('Bed');
      if (bed.status !== 'vacant') throw invalid('This bed is not vacant. Choose another bed.');

      // A returning student keeps one login within the same PG business.
      let [user] = await tx.select().from(users).where(and(eq(users.tenantId, property.tenantId), eq(users.phone, input.phone))).limit(1);
      if (user && user.role !== 'student') throw conflict('This phone number belongs to the owner or a staff member');
      if (user) {
        [user] = await tx.update(users).set({ active: true, name: input.name }).where(eq(users.id, user.id)).returning();
      } else {
        [user] = await tx.insert(users).values({ tenantId: property.tenantId, role: 'student', name: input.name, phone: input.phone }).returning();
      }
      const [student] = await tx
        .insert(students)
        .values({
          tenantId: property.tenantId,
          propertyId: property.id,
          userId: user.id,
          name: input.name,
          phone: input.phone,
          joiningDate: input.joiningDate,
          monthlyRent: input.monthlyRent,
          depositAmount: input.depositAmount,
          bedId: bed.id,
          status: input.sendInvite ? 'invitation_sent' : 'invitation_pending',
        })
        .returning();
      await tx.update(beds).set({ status: 'occupied' }).where(eq(beds.id, bed.id));
      await allocationHistoryRow(tx, student, bed.id, input.joiningDate, 'check_in');
      const token = input.sendInvite ? await createInvitation(tx, student) : null;
      await logActivity(tx, actor, { action: 'student.created', propertyId: property.id, entityType: 'student', entityId: student.id, summary: `Added ${student.name}` });
      return { student, token };
    });
    if (result.token) await sendSmsBestEffort(input.phone, `${property.name} has invited you to PG Manager: ${inviteUrl(result.token)}`);
    return c.json({ student: publicStudent(result.student), inviteUrl: result.token ? inviteUrl(result.token) : null }, 201);
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict('A current student already has this phone number, or this bed was just taken');
    throw error;
  }
});

r.get('/students/:id', async (c) => {
  const student = await loadStudent(c, c.req.param('id'));
  const db = c.get('db');
  const [room, outstanding, advance, deposit, property] = [
    await roomLabel(db, student),
    await studentOutstanding(db, student.id),
    await advanceBalance(db, student.id),
    await depositSummary(db, student.id),
    (await db.select().from(properties).where(eq(properties.id, student.propertyId)).limit(1))[0],
  ];
  const [history, invoiceRows, paymentRows, complaintRows, receiptRows, activity, depositTx, settlementRows, invitationRows] = await Promise.all([
    db.select().from(allocations).where(eq(allocations.studentId, student.id)).orderBy(desc(allocations.createdAt)),
    db.select().from(invoices).where(eq(invoices.studentId, student.id)).orderBy(desc(invoices.period)),
    db.select().from(payments).where(eq(payments.studentId, student.id)).orderBy(desc(payments.createdAt)),
    db.select().from(complaints).where(eq(complaints.studentId, student.id)).orderBy(desc(complaints.createdAt)),
    db.select({ id: receipts.id, number: receipts.number, paymentId: receipts.paymentId, voidedAt: receipts.voidedAt, amount: receipts.snapshot, createdAt: receipts.createdAt }).from(receipts).where(eq(receipts.studentId, student.id)).orderBy(desc(receipts.createdAt)),
    db.select().from(activityLog).where(eq(activityLog.entityId, student.id)).orderBy(desc(activityLog.createdAt)).limit(50),
    db.select().from(depositTransactions).where(eq(depositTransactions.studentId, student.id)).orderBy(desc(depositTransactions.createdAt)),
    db.select().from(settlements).where(eq(settlements.studentId, student.id)).orderBy(desc(settlements.createdAt)),
    db.select().from(invitations).where(and(eq(invitations.studentId, student.id))).orderBy(desc(invitations.createdAt)).limit(1),
  ]);
  const [account] = await db.select({ active: users.active, lastLoginAt: users.lastLoginAt }).from(users).where(eq(users.id, student.userId)).limit(1);
  const invite = invitationRows[0];
  const canShareInvite = invite && !invite.revokedAt && !invite.acceptedAt && invite.expiresAt > new Date();
  return c.json({
    student: publicStudent(student),
    propertyName: property.name,
    account,
    ...room,
    outstanding,
    advanceBalance: advance,
    deposit,
    history,
    invoices: invoiceRows,
    payments: paymentRows,
    complaints: complaintRows,
    receipts: receiptRows.map((row) => ({ id: row.id, number: row.number, paymentId: row.paymentId, voidedAt: row.voidedAt, amount: row.amount.amount, createdAt: row.createdAt })),
    activity,
    depositTransactions: depositTx,
    settlements: settlementRows,
    inviteUrl: canShareInvite ? inviteUrl(decrypt(invite.tokenEnc)) : null,
  });
});

r.patch('/students/:id', requirePerm('students'), async (c) => {
  const student = await loadStudent(c, c.req.param('id'));
  const { aadhaar, altIdNumber, ...input } = await parseBody(c, studentEditSchema);
  const db = c.get('db');
  const update: Partial<typeof students.$inferInsert> = { ...input };
  if (aadhaar) Object.assign(update, { aadhaarEnc: encrypt(aadhaar), aadhaarLast4: aadhaar.slice(-4) });
  if (altIdNumber) Object.assign(update, { altIdEnc: encrypt(altIdNumber), altIdLast4: altIdNumber.slice(-4) });
  try {
    const row = await db.transaction(async (tx) => {
      const [updated] = await tx.update(students).set(update).where(eq(students.id, student.id)).returning();
      if (input.phone || input.name) await tx.update(users).set({ phone: updated.phone, name: updated.name }).where(eq(users.id, student.userId));
      await logActivity(tx, c.get('user'), { action: 'student.updated', propertyId: student.propertyId, entityType: 'student', entityId: student.id, summary: `Updated ${updated.name}'s details` });
      return updated;
    });
    return c.json({ student: publicStudent(row) });
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict('Another account already uses this phone number');
    throw error;
  }
});

// Identity numbers stay masked everywhere else, and each reveal is logged.
r.get('/students/:id/identity', requirePerm('students'), async (c) => {
  const student = await loadStudent(c, c.req.param('id'));
  await logActivity(c.get('db'), c.get('user'), { action: 'student.identity_viewed', propertyId: student.propertyId, entityType: 'student', entityId: student.id, summary: `Viewed ${student.name}'s identity numbers` });
  return c.json({
    aadhaar: student.aadhaarEnc ? decrypt(student.aadhaarEnc) : null,
    altIdType: student.altIdType,
    altIdNumber: student.altIdEnc ? decrypt(student.altIdEnc) : null,
  });
});

r.post('/students/:id/invite', requirePerm('students'), async (c) => {
  const student = await loadStudent(c, c.req.param('id'));
  if (student.status === 'checked_out') throw invalid('This student has checked out');
  const property = await loadProperty(c, student.propertyId);
  const db = c.get('db');
  const token = await db.transaction(async (tx) => {
    const created = await createInvitation(tx, student);
    if (student.status === 'invitation_pending') await tx.update(students).set({ status: 'invitation_sent' }).where(eq(students.id, student.id));
    await logActivity(tx, c.get('user'), { action: 'student.invited', propertyId: student.propertyId, entityType: 'student', entityId: student.id, summary: `Sent an invitation to ${student.name}` });
    return created;
  });
  await sendSmsBestEffort(student.phone, `${property.name} has invited you to PG Manager: ${inviteUrl(token)}`);
  return c.json({ inviteUrl: inviteUrl(token) });
});

r.post('/students/:id/activate', requirePerm('students'), async (c) => {
  const student = await loadStudent(c, c.req.param('id'));
  if (student.status === 'checked_out') throw invalid('This student has checked out');
  const db = c.get('db');
  await db.transaction(async (tx) => {
    await tx.update(students).set({ status: 'active' }).where(eq(students.id, student.id));
    await tx.update(users).set({ active: true }).where(eq(users.id, student.userId));
    await logActivity(tx, c.get('user'), { action: 'student.activated', propertyId: student.propertyId, entityType: 'student', entityId: student.id, summary: `Activated ${student.name}` });
  });
  return c.json({ ok: true });
});

async function setAccountActive(c: Ctx, active: boolean) {
  const student = await loadStudent(c, c.req.param('id')!);
  if (active && student.status === 'checked_out') throw invalid('This student has checked out. Add them again to bring them back.');
  const db = c.get('db');
  await db.transaction(async (tx) => {
    await tx.update(users).set({ active }).where(eq(users.id, student.userId));
    if (!active) await tx.delete(sessions).where(eq(sessions.userId, student.userId));
    await logActivity(tx, c.get('user'), { action: active ? 'student.reactivated' : 'student.deactivated', propertyId: student.propertyId, entityType: 'student', entityId: student.id, summary: `${active ? 'Reactivated' : 'Deactivated'} ${student.name}'s account` });
  });
  return c.json({ ok: true });
}
r.post('/students/:id/deactivate', requirePerm('students'), (c) => setAccountActive(c, false));
r.post('/students/:id/reactivate', requirePerm('students'), (c) => setAccountActive(c, true));

// Allocates a student with no bed, or transfers one with a bed. Both stay inside the student's PG.
r.post('/students/:id/allocate', requirePerm('rooms'), async (c) => {
  const student = await loadStudent(c, c.req.param('id'));
  if (student.status === 'checked_out') throw invalid('This student has checked out');
  const input = await parseBody(c, allocateSchema);
  const db = c.get('db');
  const today = todayIST();
  await db.transaction(async (tx) => {
    const [bed] = await tx.select().from(beds).where(and(eq(beds.id, input.bedId), eq(beds.propertyId, student.propertyId))).for('update').limit(1);
    if (!bed) throw notFound('Bed');
    if (bed.status !== 'vacant') throw invalid('This bed is not vacant');
    if (student.bedId) {
      await tx.update(beds).set({ status: 'vacant' }).where(eq(beds.id, student.bedId));
      await tx.update(allocations).set({ toDate: today }).where(and(eq(allocations.studentId, student.id), eq(allocations.bedId, student.bedId)));
    }
    await tx.update(students).set({ bedId: bed.id, ...(input.monthlyRent !== undefined ? { monthlyRent: input.monthlyRent } : {}) }).where(eq(students.id, student.id));
    await tx.update(beds).set({ status: 'occupied' }).where(eq(beds.id, bed.id));
    await allocationHistoryRow(tx, student, bed.id, today, student.bedId ? 'transfer' : 'allocation', input.note);
    await logActivity(tx, c.get('user'), { action: student.bedId ? 'student.transferred' : 'student.allocated', propertyId: student.propertyId, entityType: 'student', entityId: student.id, summary: `${student.bedId ? 'Transferred' : 'Allocated'} ${student.name}` });
  });
  return c.json({ ok: true });
});

r.post('/students/:id/notice', requirePerm('students'), async (c) => {
  const student = await loadStudent(c, c.req.param('id'));
  const input = await parseBody(c, noticeSchema);
  await c.get('db').update(students).set({ expectedCheckoutDate: input.expectedCheckoutDate }).where(eq(students.id, student.id));
  return c.json({ ok: true });
});

r.post('/students/:id/checkout/preview', requirePerm('students'), async (c) => {
  const student = await loadStudent(c, c.req.param('id'));
  const property = await loadProperty(c, student.propertyId);
  const input = await parseBody(c, checkoutSchema);
  const { statement } = await previewCheckout(c.get('db'), student, property, input);
  return c.json({ statement });
});

r.post('/students/:id/checkout', requirePerm('students'), async (c) => {
  const student = await loadStudent(c, c.req.param('id'));
  const property = await loadProperty(c, student.propertyId);
  const input = await parseBody(c, checkoutSchema);
  const settlement = await c.get('db').transaction((tx) => confirmCheckout(tx, student, property, input, c.get('user')));
  return c.json({ settlement }, 201);
});

r.get('/students/:id/settlement.pdf', async (c) => {
  const student = await loadStudent(c, c.req.param('id'));
  const property = await loadProperty(c, student.propertyId);
  const [settlement] = await c.get('db').select().from(settlements).where(eq(settlements.studentId, student.id)).orderBy(desc(settlements.createdAt)).limit(1);
  if (!settlement) throw notFound('Settlement');
  const s = settlement.statement;
  const pdf = await renderPdf({
    title: 'Final settlement statement',
    subtitle: `${property.name}, ${property.address}`,
    sections: [
      { rows: [['Student', student.name], ['Phone', student.phone], ['Joining date', formatDate(student.joiningDate)], ['Leaving date', formatDate(s.leavingDate)], ['Monthly rent', rs(s.monthlyRent)], [`Final rent (${s.occupiedDays} days in ${formatPeriod(s.finalPeriod)})`, rs(s.finalRent)]] },
      { heading: 'Settlement', rows: [
        ['Outstanding on invoices', rs(s.outstanding)],
        ['Security deposit held', rs(s.depositHeld)],
        ['Advance balance', rs(s.advanceBalance)],
        ['Advance adjusted', rs(s.advanceUsed)],
        ['Deposit adjusted against dues', rs(s.depositUsedForDues)],
      ] },
    ],
    tables: [
      { heading: 'Invoices', columns: [{ label: 'Invoice', width: 2 }, { label: 'Month' }, { label: 'Total', align: 'right' }, { label: 'Paid', align: 'right' }, { label: 'Balance', align: 'right' }], rows: s.invoices.map((i) => [i.number, formatPeriod(i.period), rs(i.total), rs(i.paid), rs(i.balance)]) },
      ...(s.charges.length ? [{ heading: 'Pending charges', columns: [{ label: 'Description', width: 3 }, { label: 'Amount', align: 'right' as const }], rows: s.charges.map((d) => [d.description, rs(d.amount)]) }] : []),
      ...(s.damages.length ? [{ heading: 'Damages', columns: [{ label: 'Description', width: 3 }, { label: 'Amount', align: 'right' as const }], rows: s.damages.map((d) => [d.description, rs(d.amount)]) }] : []),
    ],
    highlight: s.amountDue > 0 ? { label: 'Amount due from student', value: rs(s.amountDue) } : { label: 'Refundable to student', value: rs(s.refundable) },
    footer: settlement.notes ?? undefined,
  });
  return pdfResponse(pdf, `settlement-${student.name.replace(/\W+/g, '-')}.pdf`);
});

// --- Security deposit -----------------------------------------------------------------------------

r.get('/deposits', async (c) => {
  const ids = await scopedPropertyIds(c);
  const db = c.get('db');
  const rows = await db
    .select({ id: students.id, name: students.name, status: students.status, depositAmount: students.depositAmount, propertyName: properties.name, roomNumber: rooms.number })
    .from(students)
    .innerJoin(properties, eq(properties.id, students.propertyId))
    .leftJoin(beds, eq(beds.id, students.bedId))
    .leftJoin(rooms, eq(rooms.id, beds.roomId))
    .where(inProperties(students.propertyId, ids))
    .orderBy(asc(students.name));
  const list = [];
  for (const row of rows) {
    const summary = await depositSummary(db, row.id);
    if (row.depositAmount > 0 || summary.received > 0) list.push({ ...row, ...summary });
  }
  return c.json({
    deposits: list,
    totals: {
      agreed: list.filter((d) => d.status !== 'checked_out').reduce((sum, d) => sum + d.depositAmount, 0),
      held: list.reduce((sum, d) => sum + Math.max(0, d.held), 0),
    },
  });
});

/** Refund ceiling. Before checkout it is the deposit held; after, whatever the settlement left to refund. */
async function refundable(db: Tx, student: Student) {
  const summary = await depositSummary(db, student.id);
  if (student.status !== 'checked_out') return summary.held;
  const [settlement] = await db.select().from(settlements).where(eq(settlements.studentId, student.id)).orderBy(desc(settlements.createdAt)).limit(1);
  if (!settlement) return summary.held;
  const refunds = await db.select().from(depositTransactions).where(and(eq(depositTransactions.studentId, student.id), eq(depositTransactions.type, 'refund')));
  return settlement.statement.refundable - refunds.reduce((sum, t) => sum + t.amount, 0);
}

r.get('/students/:id/deposit', async (c) => {
  const student = await loadStudent(c, c.req.param('id'));
  const db = c.get('db');
  const summary = await depositSummary(db, student.id);
  const [tx, received] = await Promise.all([
    db.select().from(depositTransactions).where(eq(depositTransactions.studentId, student.id)).orderBy(asc(depositTransactions.date)),
    db.select().from(payments).where(and(eq(payments.studentId, student.id), eq(payments.kind, 'deposit'))).orderBy(asc(payments.paymentDate)),
  ]);
  return c.json({ agreed: student.depositAmount, ...summary, refundable: await refundable(db, student), transactions: tx, payments: received });
});

r.post('/students/:id/deposit/transactions', requirePerm('payments'), async (c) => {
  const student = await loadStudent(c, c.req.param('id'));
  const input = await parseBody(c, depositTxSchema);
  const db = c.get('db');
  const row = await db.transaction(async (tx) => {
    const limit = input.type === 'refund' ? await refundable(tx, student) : (await depositSummary(tx, student.id)).held;
    if (input.amount > limit) throw invalid(`The amount is more than the available balance of ${formatINR(Math.max(0, limit))}`);
    const [created] = await tx.insert(depositTransactions).values({ ...input, tenantId: student.tenantId, propertyId: student.propertyId, studentId: student.id, createdByUserId: c.get('user').id }).returning();
    await logActivity(tx, c.get('user'), { action: `deposit.${input.type}`, propertyId: student.propertyId, entityType: 'student', entityId: student.id, summary: `${DEPOSIT_TX_LABELS[input.type]} of ${formatINR(input.amount)} for ${student.name}` });
    return created;
  });
  return c.json({ transaction: row }, 201);
});

r.get('/students/:id/deposit/statement.pdf', async (c) => {
  const student = await loadStudent(c, c.req.param('id'));
  const property = await loadProperty(c, student.propertyId);
  const db = c.get('db');
  const summary = await depositSummary(db, student.id);
  const tx = await db.select().from(depositTransactions).where(eq(depositTransactions.studentId, student.id)).orderBy(asc(depositTransactions.date));
  const received = await db.select().from(payments).where(and(eq(payments.studentId, student.id), eq(payments.kind, 'deposit'), inArray(payments.status, ['approved', 'partially_paid'])));
  const pdf = await renderPdf({
    title: 'Security deposit statement',
    subtitle: `${property.name}, ${property.address}`,
    sections: [{ rows: [['Student', student.name], ['Agreed deposit', rs(student.depositAmount)], ['Received', rs(summary.received)], ['Deductions and refunds', rs(summary.used)]] }],
    tables: [{
      heading: 'Transactions',
      columns: [{ label: 'Date' }, { label: 'Type', width: 2 }, { label: 'Details', width: 3 }, { label: 'Amount', align: 'right' }],
      rows: [
        ...received.map((p) => [formatDate(p.paymentDate), 'Received', PAYMENT_METHOD_LABELS[p.method] ?? p.method, rs(p.approvedAmount ?? 0)]),
        ...tx.map((t) => [formatDate(t.date), DEPOSIT_TX_LABELS[t.type as DepositTxType] ?? t.type, t.description ?? '', `-${rs(t.amount)}`]),
      ],
    }],
    highlight: { label: 'Balance held', value: rs(Math.max(0, summary.held)) },
  });
  return pdfResponse(pdf, `deposit-${student.name.replace(/\W+/g, '-')}.pdf`);
});

r.get('/activity', requirePerm('reports'), async (c) => {
  const ids = await allowedPropertyIds(c);
  const actor = c.req.query('userId');
  const rows = await c.get('db')
    .select()
    .from(activityLog)
    .where(and(eq(activityLog.tenantId, tenantId(c)), actor ? eq(activityLog.actorUserId, actor) : undefined))
    .orderBy(desc(activityLog.createdAt))
    .limit(200);
  const user = c.get('user');
  return c.json({ activity: user.role === 'owner' ? rows : rows.filter((row) => !row.propertyId || ids.includes(row.propertyId)) });
});

export default r;
