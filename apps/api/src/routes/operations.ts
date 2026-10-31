import {
  formatINR,
  addDays,
  ANNOUNCEMENT_LABELS,
  announcementSchema,
  COLLECTED_PAYMENT_STATUSES,
  commentSchema,
  COMPLAINT_STATUS_LABELS,
  EXPENSE_CATEGORY_LABELS,
  expenseSchema,
  monthEnd,
  PAYMENT_KIND_LABELS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  periodOf,
  STUDENT_STATUS_LABELS,
  staffSchema,
  staffUpdateSchema,
  todayIST,
  complaintUpdateSchema,
  type ExpenseCategory,
  type PaymentKind,
  type PaymentStatus,
  type StudentStatus,
} from '@pg/shared';
import { and, asc, count, desc, eq, gte, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import { announcements, beds, complaintComments, complaints, expenses, invoices, notifications, payments, properties, rooms, sessions, students, users } from '../db/schema';
import { allowedPropertyIds, inProperties, loadProperty, publicUser, requirePerm, requireRole, router, scopedPropertyIds, tenantId, type Ctx } from '../lib/context';
import { hashPassword } from '../lib/crypto';
import { exportResponse } from '../lib/documents';
import { conflict, invalid, isUniqueViolation, notFound, parseBody } from '../lib/http';
import { logActivity, notify } from '../lib/notify';
import { advanceBalance, syncOverdue } from '../services/billing';

const r = router();
const staffOnly = requireRole('owner', 'staff');

// --- Owner dashboard ------------------------------------------------------------------------------

r.get('/dashboard', staffOnly, async (c) => {
  const ids = await scopedPropertyIds(c);
  const db = c.get('db');
  const today = todayIST();
  const period = periodOf(today);
  await syncOverdue(db, today, tenantId(c));

  const studentRows = await db.select({ status: students.status, n: count() }).from(students).where(inProperties(students.propertyId, ids)).groupBy(students.status);
  const n = (status: string) => studentRows.find((s) => s.status === status)?.n ?? 0;
  const bedRows = await db.select({ status: beds.status, n: count() }).from(beds).where(inProperties(beds.propertyId, ids)).groupBy(beds.status);
  const bedCount = (status: string) => bedRows.find((b) => b.status === status)?.n ?? 0;

  const [generated] = await db.select({ total: sql<string>`coalesce(sum(${invoices.total}), 0)` }).from(invoices)
    .where(and(inProperties(invoices.propertyId, ids), eq(invoices.period, period), ne(invoices.status, 'cancelled')));
  const [collected] = await db.select({ total: sql<string>`coalesce(sum(${payments.approvedAmount}), 0)` }).from(payments)
    .where(and(inProperties(payments.propertyId, ids), eq(payments.kind, 'rent'), inArray(payments.status, COLLECTED_PAYMENT_STATUSES), gte(payments.paymentDate, `${period}-01`), lte(payments.paymentDate, monthEnd(period))));
  const balances = await db.select({ status: invoices.status, total: sql<string>`coalesce(sum(${invoices.total} - ${invoices.paid}), 0)`, n: count() }).from(invoices)
    .where(and(inProperties(invoices.propertyId, ids), inArray(invoices.status, ['unpaid', 'partial', 'overdue']))).groupBy(invoices.status);
  const balance = (...statuses: string[]) => balances.filter((b) => statuses.includes(b.status)).reduce((sum, b) => sum + Number(b.total), 0);
  const [awaiting] = await db.select({ n: count(), total: sql<string>`coalesce(sum(${payments.amount}), 0)` }).from(payments)
    .where(and(inProperties(payments.propertyId, ids), eq(payments.status, 'pending_verification')));
  const [expenseTotal] = await db.select({ total: sql<string>`coalesce(sum(${expenses.amount}), 0)` }).from(expenses)
    .where(and(inProperties(expenses.propertyId, ids), gte(expenses.date, `${period}-01`), lte(expenses.date, monthEnd(period)), inArray(expenses.approvalStatus, ['not_required', 'approved'])));

  const recentAdmissions = await db.select({ id: students.id, name: students.name, joiningDate: students.joiningDate, status: students.status, roomNumber: rooms.number })
    .from(students).leftJoin(beds, eq(beds.id, students.bedId)).leftJoin(rooms, eq(rooms.id, beds.roomId))
    .where(and(inProperties(students.propertyId, ids), ne(students.status, 'checked_out'))).orderBy(desc(students.joiningDate)).limit(5);
  const upcomingCheckouts = await db.select({ id: students.id, name: students.name, expectedCheckoutDate: students.expectedCheckoutDate, roomNumber: rooms.number })
    .from(students).leftJoin(beds, eq(beds.id, students.bedId)).leftJoin(rooms, eq(rooms.id, beds.roomId))
    .where(and(inProperties(students.propertyId, ids), ne(students.status, 'checked_out'), lte(students.expectedCheckoutDate, addDays(today, 30)))).orderBy(asc(students.expectedCheckoutDate)).limit(5);
  const pendingComplaints = await db.select({ id: complaints.id, category: complaints.category, description: complaints.description, status: complaints.status, createdAt: complaints.createdAt, studentName: students.name })
    .from(complaints).innerJoin(students, eq(students.id, complaints.studentId))
    .where(and(inProperties(complaints.propertyId, ids), inArray(complaints.status, ['open', 'assigned', 'in_progress']))).orderBy(desc(complaints.createdAt));

  // Advance payments are money held for future rent, so they stay out of "rent collected".
  const advanceRows = await db.select({ studentId: payments.studentId, studentName: students.name, status: students.status }).from(payments)
    .innerJoin(students, eq(students.id, payments.studentId))
    .where(and(inProperties(payments.propertyId, ids), eq(payments.kind, 'advance'), inArray(payments.status, COLLECTED_PAYMENT_STATUSES), ne(students.status, 'checked_out')));
  const advanceByStudent = new Map<string, { studentId: string; studentName: string; balance: number }>();
  for (const row of advanceRows) {
    if (!advanceByStudent.has(row.studentId)) advanceByStudent.set(row.studentId, { studentId: row.studentId, studentName: row.studentName, balance: await advanceBalance(db, row.studentId) });
  }
  const advances = [...advanceByStudent.values()].filter((a) => a.balance > 0);
  const [depositIn] = await db.select({ total: sql<string>`coalesce(sum(${payments.approvedAmount}), 0)` }).from(payments)
    .innerJoin(students, eq(students.id, payments.studentId))
    .where(and(inProperties(payments.propertyId, ids), eq(payments.kind, 'deposit'), inArray(payments.status, COLLECTED_PAYMENT_STATUSES), ne(students.status, 'checked_out')));

  return c.json({
    period,
    totalStudents: studentRows.filter((s) => s.status !== 'checked_out').reduce((sum, s) => sum + s.n, 0),
    activeStudents: n('active'),
    vacantBeds: bedCount('vacant'),
    occupiedBeds: bedCount('occupied'),
    maintenanceBeds: bedCount('maintenance'),
    rentGenerated: Number(generated.total),
    rentCollected: Number(collected.total),
    pendingPayments: balance('unpaid', 'partial'),
    overduePayments: balance('overdue'),
    overdueCount: balances.find((b) => b.status === 'overdue')?.n ?? 0,
    awaitingApproval: { count: awaiting.n, amount: Number(awaiting.total) },
    monthlyExpenses: Number(expenseTotal.total),
    advances: { total: advances.reduce((sum, a) => sum + a.balance, 0), list: advances.slice(0, 5) },
    depositsReceived: Number(depositIn.total),
    recentAdmissions,
    upcomingCheckouts,
    pendingComplaintsCount: pendingComplaints.length,
    pendingComplaints: pendingComplaints.slice(0, 5),
  });
});

// --- Expenses -------------------------------------------------------------------------------------

r.get('/expenses', staffOnly, requirePerm('expenses'), async (c) => {
  const ids = await scopedPropertyIds(c);
  const from = c.req.query('from');
  const to = c.req.query('to');
  const category = c.req.query('category');
  const db = c.get('db');
  const where = and(inProperties(expenses.propertyId, ids), from ? gte(expenses.date, from) : undefined, to ? lte(expenses.date, to) : undefined, category ? eq(expenses.category, category) : undefined);
  const rows = await db
    .select({ expense: expenses, addedByName: users.name, propertyName: properties.name })
    .from(expenses).innerJoin(users, eq(users.id, expenses.addedByUserId)).innerJoin(properties, eq(properties.id, expenses.propertyId))
    .where(where).orderBy(desc(expenses.date), desc(expenses.createdAt)).limit(300);
  return c.json({ expenses: rows.map((row) => ({ ...row.expense, addedByName: row.addedByName, propertyName: row.propertyName })) });
});

r.post('/expenses', staffOnly, requirePerm('expenses'), async (c) => {
  const input = await parseBody(c, expenseSchema);
  const property = await loadProperty(c, input.propertyId);
  const db = c.get('db');
  const user = c.get('user');
  // The owner's own entries never wait for approval.
  const approvalStatus = property.expenseApprovalEnabled && user.role !== 'owner' ? 'pending' : 'not_required';
  const row = await db.transaction(async (tx) => {
    const [created] = await tx.insert(expenses).values({ ...input, tenantId: property.tenantId, addedByUserId: user.id, approvalStatus }).returning();
    await logActivity(tx, user, { action: 'expense.added', propertyId: property.id, entityType: 'expense', entityId: created.id, summary: `${EXPENSE_CATEGORY_LABELS[input.category as ExpenseCategory]} expense of ${formatINR(input.amount)}` });
    return created;
  });
  return c.json({ expense: row }, 201);
});

async function loadExpense(c: Ctx) {
  const [row] = await c.get('db').select().from(expenses).where(and(eq(expenses.id, c.req.param('id')!), eq(expenses.tenantId, tenantId(c)))).limit(1);
  if (!row || !(await allowedPropertyIds(c)).includes(row.propertyId)) throw notFound('Expense');
  return row;
}

r.patch('/expenses/:id', staffOnly, requirePerm('expenses'), async (c) => {
  const existing = await loadExpense(c);
  const input = await parseBody(c, expenseSchema);
  if (input.propertyId !== existing.propertyId) await loadProperty(c, input.propertyId);
  const [row] = await c.get('db').update(expenses).set(input).where(eq(expenses.id, existing.id)).returning();
  return c.json({ expense: row });
});

r.delete('/expenses/:id', staffOnly, requirePerm('expenses'), async (c) => {
  const existing = await loadExpense(c);
  const db = c.get('db');
  await db.transaction(async (tx) => {
    await tx.delete(expenses).where(eq(expenses.id, existing.id));
    await logActivity(tx, c.get('user'), { action: 'expense.deleted', propertyId: existing.propertyId, summary: `Deleted ${existing.category} expense of ${formatINR(existing.amount)} dated ${existing.date}` });
  });
  return c.json({ ok: true });
});

r.post('/expenses/:id/review', requireRole('owner'), async (c) => {
  const existing = await loadExpense(c);
  const body = await c.req.json().catch(() => ({}));
  if (!['approved', 'rejected'].includes(body.status)) throw invalid('Choose approved or rejected');
  if (existing.approvalStatus !== 'pending') throw invalid('This expense is not waiting for approval');
  const [row] = await c.get('db').update(expenses).set({ approvalStatus: body.status, reviewedByUserId: c.get('user').id }).where(eq(expenses.id, existing.id)).returning();
  return c.json({ expense: row });
});

// --- Complaints -----------------------------------------------------------------------------------

async function complaintDetail(c: Ctx, complaint: typeof complaints.$inferSelect) {
  const db = c.get('db');
  const comments = await db
    .select({ id: complaintComments.id, body: complaintComments.body, statusChange: complaintComments.statusChange, createdAt: complaintComments.createdAt, authorName: users.name, authorRole: users.role })
    .from(complaintComments).innerJoin(users, eq(users.id, complaintComments.userId))
    .where(eq(complaintComments.complaintId, complaint.id)).orderBy(asc(complaintComments.createdAt));
  const [student] = await db.select({ id: students.id, name: students.name, phone: students.phone, bedId: students.bedId }).from(students).where(eq(students.id, complaint.studentId)).limit(1);
  const [assignee] = complaint.assignedToUserId ? await db.select({ name: users.name }).from(users).where(eq(users.id, complaint.assignedToUserId)).limit(1) : [null];
  return { complaint, comments, student, assigneeName: assignee?.name ?? null };
}

r.get('/complaints', staffOnly, requirePerm('complaints'), async (c) => {
  const ids = await scopedPropertyIds(c);
  const status = c.req.query('status');
  const rows = await c.get('db')
    .select({ complaint: complaints, studentName: students.name, roomNumber: rooms.number, assigneeName: users.name })
    .from(complaints)
    .innerJoin(students, eq(students.id, complaints.studentId))
    .leftJoin(beds, eq(beds.id, students.bedId)).leftJoin(rooms, eq(rooms.id, beds.roomId))
    .leftJoin(users, eq(users.id, complaints.assignedToUserId))
    .where(and(inProperties(complaints.propertyId, ids), status ? eq(complaints.status, status) : undefined))
    .orderBy(desc(complaints.createdAt)).limit(300);
  return c.json({ complaints: rows.map((row) => ({ ...row.complaint, studentName: row.studentName, roomNumber: row.roomNumber, assigneeName: row.assigneeName })) });
});

async function loadComplaintForStaff(c: Ctx) {
  const [row] = await c.get('db').select().from(complaints).where(and(eq(complaints.id, c.req.param('id')!), eq(complaints.tenantId, tenantId(c)))).limit(1);
  if (!row || !(await allowedPropertyIds(c)).includes(row.propertyId)) throw notFound('Complaint');
  return row;
}

r.get('/complaints/:id', staffOnly, requirePerm('complaints'), async (c) => c.json(await complaintDetail(c, await loadComplaintForStaff(c))));

r.patch('/complaints/:id', staffOnly, requirePerm('complaints'), async (c) => {
  const complaint = await loadComplaintForStaff(c);
  const input = await parseBody(c, complaintUpdateSchema);
  const db = c.get('db');
  const actor = c.get('user');
  if (input.assignedToUserId) {
    const [assignee] = await db.select().from(users).where(and(eq(users.id, input.assignedToUserId), eq(users.tenantId, complaint.tenantId), inArray(users.role, ['owner', 'staff']))).limit(1);
    if (!assignee) throw notFound('Staff member');
  }
  let status = input.status ?? complaint.status;
  // Assigning an open complaint moves it on, without overriding a status chosen in the same request.
  if (!input.status && input.assignedToUserId && complaint.status === 'open') status = 'assigned';
  if (status === 'resolved' && !(input.resolution ?? complaint.resolution)) throw invalid('Record how this complaint was resolved');
  await db.transaction(async (tx) => {
    await tx.update(complaints).set({
      ...input,
      status,
      resolvedAt: status === 'resolved' && !complaint.resolvedAt ? new Date() : complaint.resolvedAt,
      closedAt: status === 'closed' ? new Date() : null,
    }).where(eq(complaints.id, complaint.id));
    if (status !== complaint.status) {
      await tx.insert(complaintComments).values({ complaintId: complaint.id, userId: actor.id, body: input.resolution && status === 'resolved' ? input.resolution : `Status changed to ${COMPLAINT_STATUS_LABELS[status as keyof typeof COMPLAINT_STATUS_LABELS]}`, statusChange: status });
    }
    const [student] = await tx.select().from(students).where(eq(students.id, complaint.studentId)).limit(1);
    await notify(tx, student.userId, { tenantId: complaint.tenantId, type: 'complaint_updated', title: 'Complaint updated', body: `Your ${complaint.category} complaint is now ${COMPLAINT_STATUS_LABELS[status as keyof typeof COMPLAINT_STATUS_LABELS].toLowerCase()}.`, link: `/portal/complaints/${complaint.id}` });
    if (input.assignedToUserId && input.assignedToUserId !== complaint.assignedToUserId) {
      await notify(tx, input.assignedToUserId, { tenantId: complaint.tenantId, type: 'complaint_assigned', title: 'Complaint assigned to you', body: `${complaint.category}: ${complaint.description.slice(0, 80)}`, link: `/complaints/${complaint.id}` });
    }
    await logActivity(tx, actor, { action: 'complaint.updated', propertyId: complaint.propertyId, entityType: 'complaint', entityId: complaint.id, summary: `${complaint.category} complaint: ${status}` });
  });
  const [fresh] = await db.select().from(complaints).where(eq(complaints.id, complaint.id)).limit(1);
  return c.json(await complaintDetail(c, fresh));
});

r.post('/complaints/:id/comments', staffOnly, requirePerm('complaints'), async (c) => {
  const complaint = await loadComplaintForStaff(c);
  const { body } = await parseBody(c, commentSchema);
  const db = c.get('db');
  await db.transaction(async (tx) => {
    await tx.insert(complaintComments).values({ complaintId: complaint.id, userId: c.get('user').id, body });
    const [student] = await tx.select().from(students).where(eq(students.id, complaint.studentId)).limit(1);
    await notify(tx, student.userId, { tenantId: complaint.tenantId, type: 'complaint_updated', title: 'New response on your complaint', body: body.slice(0, 120), link: `/portal/complaints/${complaint.id}` });
  });
  return c.json({ ok: true }, 201);
});

// --- Announcements --------------------------------------------------------------------------------

r.get('/announcements', staffOnly, async (c) => {
  const ids = await scopedPropertyIds(c);
  const rows = await c.get('db')
    .select({ announcement: announcements, propertyName: properties.name })
    .from(announcements).innerJoin(properties, eq(properties.id, announcements.propertyId))
    .where(inProperties(announcements.propertyId, ids)).orderBy(desc(announcements.createdAt)).limit(100);
  return c.json({ announcements: rows.map((row) => ({ ...row.announcement, propertyName: row.propertyName })) });
});

r.post('/announcements', staffOnly, requirePerm('announcements'), async (c) => {
  const input = await parseBody(c, announcementSchema);
  const property = await loadProperty(c, input.propertyId);
  const db = c.get('db');
  const row = await db.transaction(async (tx) => {
    const [created] = await tx.insert(announcements).values({ ...input, tenantId: property.tenantId, createdByUserId: c.get('user').id }).returning();
    const residents = await tx.select({ userId: students.userId }).from(students).where(and(eq(students.propertyId, property.id), ne(students.status, 'checked_out')));
    for (const resident of residents) {
      await notify(tx, resident.userId, { tenantId: property.tenantId, type: 'announcement', title: `${ANNOUNCEMENT_LABELS[input.category]}: ${input.title}`, body: input.body.slice(0, 140), link: '/portal/announcements' });
    }
    await logActivity(tx, c.get('user'), { action: 'announcement.created', propertyId: property.id, summary: input.title });
    return created;
  });
  return c.json({ announcement: row }, 201);
});

r.delete('/announcements/:id', staffOnly, requirePerm('announcements'), async (c) => {
  const db = c.get('db');
  const [row] = await db.select().from(announcements).where(and(eq(announcements.id, c.req.param('id')), eq(announcements.tenantId, tenantId(c)))).limit(1);
  if (!row || !(await allowedPropertyIds(c)).includes(row.propertyId)) throw notFound('Announcement');
  await db.delete(announcements).where(eq(announcements.id, row.id));
  return c.json({ ok: true });
});

// --- Notifications --------------------------------------------------------------------------------

r.get('/notifications', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  const rows = await db.select().from(notifications).where(eq(notifications.userId, user.id)).orderBy(desc(notifications.createdAt)).limit(100);
  const [{ n }] = await db.select({ n: count() }).from(notifications).where(and(eq(notifications.userId, user.id), isNull(notifications.readAt)));
  return c.json({ notifications: rows, unread: n });
});

r.post('/notifications/read-all', async (c) => {
  await c.get('db').update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.userId, c.get('user').id), isNull(notifications.readAt)));
  return c.json({ ok: true });
});

r.post('/notifications/:id/read', async (c) => {
  await c.get('db').update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.id, c.req.param('id')), eq(notifications.userId, c.get('user').id)));
  return c.json({ ok: true });
});

// --- Reports --------------------------------------------------------------------------------------

function rangeOf(c: Ctx) {
  const period = periodOf(todayIST());
  return { from: c.req.query('from') || `${period}-01`, to: c.req.query('to') || monthEnd(period) };
}

r.get('/reports/students', staffOnly, requirePerm('reports'), async (c) => {
  const ids = await scopedPropertyIds(c);
  const db = c.get('db');
  const { from, to } = rangeOf(c);
  const rows = await db.select().from(students).where(inProperties(students.propertyId, ids));
  const bedRows = await db.select({ status: beds.status, n: count() }).from(beds).where(inProperties(beds.propertyId, ids)).groupBy(beds.status);
  const totalBeds = bedRows.reduce((sum, b) => sum + b.n, 0);
  const occupied = bedRows.find((b) => b.status === 'occupied')?.n ?? 0;
  const current = rows.filter((s) => s.status !== 'checked_out');
  return c.json({
    from, to,
    totalStudents: current.length,
    activeStudents: rows.filter((s) => s.status === 'active').length,
    checkedOutStudents: rows.filter((s) => s.status === 'checked_out').length,
    newAdmissions: rows.filter((s) => s.joiningDate >= from && s.joiningDate <= to).length,
    incompleteProfiles: rows.filter((s) => ['invitation_pending', 'invitation_sent', 'profile_incomplete'].includes(s.status)).length,
    totalBeds,
    occupiedBeds: occupied,
    availableBeds: bedRows.find((b) => b.status === 'vacant')?.n ?? 0,
    occupancyRate: totalBeds ? Math.round((occupied / totalBeds) * 1000) / 10 : 0,
    byStatus: Object.entries(STUDENT_STATUS_LABELS).map(([status, label]) => ({ status, label, count: rows.filter((s) => s.status === (status as StudentStatus)).length })),
  });
});

r.get('/reports/financial', staffOnly, requirePerm('reports'), async (c) => {
  const ids = await scopedPropertyIds(c);
  const db = c.get('db');
  const { from, to } = rangeOf(c);
  const fromPeriod = from.slice(0, 7);
  const toPeriod = to.slice(0, 7);
  await syncOverdue(db, todayIST(), tenantId(c));

  const invoiceRows = await db.select().from(invoices)
    .where(and(inProperties(invoices.propertyId, ids), gte(invoices.period, fromPeriod), lte(invoices.period, toPeriod), ne(invoices.status, 'cancelled')));
  const paymentRows = await db.select().from(payments)
    .where(and(inProperties(payments.propertyId, ids), inArray(payments.status, COLLECTED_PAYMENT_STATUSES), gte(payments.paymentDate, from), lte(payments.paymentDate, to)));
  const expenseRows = await db.select().from(expenses)
    .where(and(inProperties(expenses.propertyId, ids), gte(expenses.date, from), lte(expenses.date, to), inArray(expenses.approvalStatus, ['not_required', 'approved'])));

  const sum = <T,>(rows: T[], fn: (row: T) => number) => rows.reduce((total, row) => total + fn(row), 0);
  const collectedOf = (kind: string) => sum(paymentRows.filter((p) => p.kind === kind), (p) => p.approvedAmount ?? 0);
  // Adjustments only move money the PG already holds, so they are not cash income.
  const cash = paymentRows.filter((p) => !p.method.endsWith('_adjustment'));

  const months = [...new Set([...invoiceRows.map((i) => i.period), ...cash.map((p) => p.paymentDate.slice(0, 7)), ...expenseRows.map((e) => e.date.slice(0, 7))])].sort();
  const monthly = months.map((period) => {
    const income = sum(cash.filter((p) => p.paymentDate.startsWith(period)), (p) => p.approvedAmount ?? 0);
    const spent = sum(expenseRows.filter((e) => e.date.startsWith(period)), (e) => e.amount);
    return { period, income, expenses: spent, net: income - spent };
  });

  const payload = {
    from, to,
    rentGenerated: sum(invoiceRows, (i) => i.total),
    rentCollected: collectedOf('rent'),
    pendingRent: sum(invoiceRows.filter((i) => ['unpaid', 'partial'].includes(i.status)), (i) => i.total - i.paid),
    overdueRent: sum(invoiceRows.filter((i) => i.status === 'overdue'), (i) => i.total - i.paid),
    partialPayments: invoiceRows.filter((i) => i.paid > 0 && i.paid < i.total).length,
    advancesReceived: collectedOf('advance'),
    depositsReceived: collectedOf('deposit'),
    totalExpenses: sum(expenseRows, (e) => e.amount),
    expensesByCategory: Object.entries(EXPENSE_CATEGORY_LABELS).map(([category, label]) => ({ category, label, amount: sum(expenseRows.filter((e) => e.category === category), (e) => e.amount) })).filter((e) => e.amount > 0),
    monthly,
  };

  const format = c.req.query('format');
  if (format) {
    return exportResponse(format, {
      title: `Monthly income and expenses ${from} to ${to}`,
      columns: [{ label: 'Month', key: 'period' }, { label: 'Income', key: 'income', money: true }, { label: 'Expenses', key: 'expenses', money: true }, { label: 'Net', key: 'net', money: true }],
      rows: monthly,
    });
  }
  return c.json(payload);
});

r.get('/reports/invoices', staffOnly, requirePerm('reports'), async (c) => {
  const ids = await scopedPropertyIds(c);
  const { from, to } = rangeOf(c);
  const db = c.get('db');
  await syncOverdue(db, todayIST(), tenantId(c));
  const rows = await db
    .select({ number: invoices.number, period: invoices.period, dueDate: invoices.dueDate, status: invoices.status, total: invoices.total, paid: invoices.paid, studentName: students.name, propertyName: properties.name })
    .from(invoices).innerJoin(students, eq(students.id, invoices.studentId)).innerJoin(properties, eq(properties.id, invoices.propertyId))
    .where(and(inProperties(invoices.propertyId, ids), gte(invoices.period, from.slice(0, 7)), lte(invoices.period, to.slice(0, 7))))
    .orderBy(asc(invoices.period), asc(students.name));
  return exportResponse(c.req.query('format') ?? 'csv', {
    title: `Rent invoices ${from} to ${to}`,
    columns: [
      { label: 'Invoice', key: 'number' }, { label: 'Month', key: 'period' }, { label: 'Student', key: 'studentName' }, { label: 'PG', key: 'propertyName' }, { label: 'Due date', key: 'dueDate' },
      { label: 'Status', key: 'status' }, { label: 'Total', key: 'total', money: true }, { label: 'Paid', key: 'paid', money: true }, { label: 'Balance', key: 'balance', money: true },
    ],
    rows: rows.map((row) => ({ ...row, balance: row.status === 'cancelled' ? 0 : row.total - row.paid })),
  });
});

r.get('/reports/expenses', staffOnly, requirePerm('reports'), async (c) => {
  const ids = await scopedPropertyIds(c);
  const { from, to } = rangeOf(c);
  const rows = await c.get('db')
    .select({ date: expenses.date, category: expenses.category, amount: expenses.amount, description: expenses.description, method: expenses.method, approvalStatus: expenses.approvalStatus, propertyName: properties.name, addedBy: users.name })
    .from(expenses).innerJoin(properties, eq(properties.id, expenses.propertyId)).innerJoin(users, eq(users.id, expenses.addedByUserId))
    .where(and(inProperties(expenses.propertyId, ids), gte(expenses.date, from), lte(expenses.date, to))).orderBy(asc(expenses.date));
  return exportResponse(c.req.query('format') ?? 'csv', {
    title: `Expenses ${from} to ${to}`,
    columns: [{ label: 'Date', key: 'date' }, { label: 'PG', key: 'propertyName' }, { label: 'Category', key: 'categoryLabel' }, { label: 'Amount', key: 'amount', money: true }, { label: 'Description', key: 'description' }, { label: 'Method', key: 'methodLabel' }, { label: 'Added by', key: 'addedBy' }],
    rows: rows.map((row) => ({ ...row, categoryLabel: EXPENSE_CATEGORY_LABELS[row.category as ExpenseCategory], methodLabel: PAYMENT_METHOD_LABELS[row.method] ?? row.method })),
  });
});

r.get('/reports/payments', staffOnly, requirePerm('reports'), async (c) => {
  const ids = await scopedPropertyIds(c);
  const { from, to } = rangeOf(c);
  const studentId = c.req.query('studentId');
  const rows = await c.get('db')
    .select({ payment: payments, studentName: students.name, invoiceNumber: invoices.number })
    .from(payments).innerJoin(students, eq(students.id, payments.studentId)).leftJoin(invoices, eq(invoices.id, payments.invoiceId))
    .where(and(inProperties(payments.propertyId, ids), gte(payments.paymentDate, from), lte(payments.paymentDate, to), studentId ? eq(payments.studentId, studentId) : undefined))
    .orderBy(asc(students.name), asc(payments.paymentDate));
  return exportResponse(c.req.query('format') ?? 'csv', {
    title: `Student payment history ${from} to ${to}`,
    columns: [
      { label: 'Student', key: 'studentName' }, { label: 'Date', key: 'paymentDate' }, { label: 'Type', key: 'kindLabel' }, { label: 'Invoice', key: 'invoiceNumber' }, { label: 'Claimed', key: 'amount', money: true },
      { label: 'Confirmed', key: 'approvedAmount', money: true }, { label: 'Method', key: 'methodLabel' }, { label: 'UTR', key: 'utr' }, { label: 'Status', key: 'statusLabel' },
    ],
    rows: rows.map((row) => ({
      ...row.payment, studentName: row.studentName, invoiceNumber: row.invoiceNumber,
      kindLabel: PAYMENT_KIND_LABELS[row.payment.kind as PaymentKind], methodLabel: PAYMENT_METHOD_LABELS[row.payment.method] ?? row.payment.method, statusLabel: PAYMENT_STATUS_LABELS[row.payment.status as PaymentStatus],
    })),
  });
});

// --- Staff ----------------------------------------------------------------------------------------

r.get('/staff', staffOnly, async (c) => {
  const rows = await c.get('db').select().from(users).where(and(eq(users.tenantId, tenantId(c)), inArray(users.role, ['owner', 'staff']))).orderBy(asc(users.role), asc(users.name));
  return c.json({ staff: rows.map(publicUser) });
});

async function assertOwnProperties(c: Ctx, ids: string[]) {
  const allowed = await allowedPropertyIds(c);
  if (ids.some((id) => !allowed.includes(id))) throw notFound('Property');
}

r.post('/staff', requireRole('owner'), async (c) => {
  const input = await parseBody(c, staffSchema);
  await assertOwnProperties(c, input.propertyIds);
  const db = c.get('db');
  const { password, ...fields } = input;
  try {
    const [row] = await db.insert(users).values({ ...fields, email: fields.email || null, tenantId: tenantId(c), role: 'staff', passwordHash: await hashPassword(password) }).returning();
    await logActivity(db, c.get('user'), { action: 'staff.created', entityType: 'user', entityId: row.id, summary: `Added staff member ${row.name}` });
    return c.json({ staff: publicUser(row) }, 201);
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict('Someone in your account already uses this phone number');
    throw error;
  }
});

r.patch('/staff/:id', requireRole('owner'), async (c) => {
  const db = c.get('db');
  const [existing] = await db.select().from(users).where(and(eq(users.id, c.req.param('id')), eq(users.tenantId, tenantId(c)), eq(users.role, 'staff'))).limit(1);
  if (!existing) throw notFound('Staff member');
  const { password, ...input } = await parseBody(c, staffUpdateSchema);
  if (input.propertyIds) await assertOwnProperties(c, input.propertyIds);
  const update: Partial<typeof users.$inferInsert> = { ...input };
  if (password) update.passwordHash = await hashPassword(password);
  const row = await db.transaction(async (tx) => {
    const [updated] = await tx.update(users).set(update).where(eq(users.id, existing.id)).returning();
    if (input.active === false || password) await tx.delete(sessions).where(eq(sessions.userId, existing.id));
    await logActivity(tx, c.get('user'), { action: 'staff.updated', entityType: 'user', entityId: existing.id, summary: `Updated staff member ${existing.name}` });
    return updated;
  });
  return c.json({ staff: publicUser(row) });
});

export default r;
