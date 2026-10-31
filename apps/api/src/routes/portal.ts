import { commentSchema, formatINR, complaintSchema, studentPaymentSchema, studentProfileSchema, todayIST } from '@pg/shared';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { announcements, beds, complaintComments, complaints, files, floors, buildings, allocations, invoices, paymentEvents, payments, properties, receipts, rooms, students, users } from '../db/schema';
import { currentStudent, publicStudent, requireRole, router, type Ctx } from '../lib/context';
import { decrypt, encrypt } from '../lib/crypto';
import { conflict, invalid, isUniqueViolation, notFound, parseBody } from '../lib/http';
import { logActivity, notifyManagers } from '../lib/notify';
import { advanceBalance, depositSummary, studentOutstanding, syncOverdue } from '../services/billing';

/** Every route resolves the student from the session, so a student can only ever reach their own records. */
const r = router();
r.use('*', requireRole('student'));

r.get('/dashboard', async (c) => {
  const student = await currentStudent(c);
  const db = c.get('db');
  await syncOverdue(db, todayIST(), student.tenantId);
  const [property] = await db.select().from(properties).where(eq(properties.id, student.propertyId)).limit(1);
  const [room] = student.bedId
    ? await db.select({ roomNumber: rooms.number, bedNumber: beds.number }).from(beds).innerJoin(rooms, eq(rooms.id, beds.roomId)).where(eq(beds.id, student.bedId)).limit(1)
    : [null];
  const open = await db.select().from(invoices).where(and(eq(invoices.studentId, student.id), inArray(invoices.status, ['unpaid', 'partial', 'overdue']))).orderBy(asc(invoices.dueDate));
  const pendingProofs = await db.select({ id: payments.id, amount: payments.amount, status: payments.status, paymentDate: payments.paymentDate }).from(payments)
    .where(and(eq(payments.studentId, student.id), eq(payments.status, 'pending_verification')));
  const latest = await db.select().from(announcements).where(eq(announcements.propertyId, student.propertyId)).orderBy(desc(announcements.createdAt)).limit(3);
  return c.json({
    student: publicStudent(student),
    pgName: property.name,
    room,
    outstanding: Math.max(0, await studentOutstanding(db, student.id)),
    advanceBalance: await advanceBalance(db, student.id),
    deposit: await depositSummary(db, student.id),
    openInvoices: open,
    pendingProofs,
    announcements: latest,
    profileComplete: !!student.profileCompletedAt,
  });
});

r.get('/profile', async (c) => {
  const student = await currentStudent(c);
  const [property] = await c.get('db').select({ requireIdProof: properties.requireIdProof }).from(properties).where(eq(properties.id, student.propertyId)).limit(1);
  return c.json({
    student: publicStudent(student),
    requireIdProof: property.requireIdProof,
    aadhaarMasked: student.aadhaarLast4 ? `XXXX XXXX ${student.aadhaarLast4}` : null,
    altIdMasked: student.altIdLast4 ? `****${student.altIdLast4}` : null,
  });
});

r.patch('/profile', async (c) => {
  const student = await currentStudent(c);
  const { aadhaar, altIdNumber, ...input } = await parseBody(c, studentProfileSchema);
  const db = c.get('db');
  const [property] = await db.select().from(properties).where(eq(properties.id, student.propertyId)).limit(1);
  const hasId = !!(aadhaar || student.aadhaarEnc || altIdNumber || student.altIdEnc);
  if (property.requireIdProof && !hasId) throw invalid('Your PG requires an identity number. Enter your Aadhaar or another ID.');
  if (altIdNumber && !input.altIdType) throw invalid('Select the type of ID you entered');

  const update: Partial<typeof students.$inferInsert> = { ...input, email: input.email || null };
  if (aadhaar) Object.assign(update, { aadhaarEnc: encrypt(aadhaar), aadhaarLast4: aadhaar.slice(-4) });
  if (altIdNumber) Object.assign(update, { altIdEnc: encrypt(altIdNumber), altIdLast4: altIdNumber.slice(-4) });
  const firstCompletion = !student.profileCompletedAt;
  if (firstCompletion) update.profileCompletedAt = new Date();
  if (student.status !== 'active') update.status = 'profile_completed';

  const row = await db.transaction(async (tx) => {
    const [updated] = await tx.update(students).set(update).where(eq(students.id, student.id)).returning();
    await tx.update(users).set({ name: updated.name, email: updated.email }).where(eq(users.id, student.userId));
    await logActivity(tx, { id: student.userId, name: updated.name, tenantId: student.tenantId }, { action: firstCompletion ? 'student.profile_completed' : 'student.profile_updated', propertyId: student.propertyId, entityType: 'student', entityId: student.id, summary: `${updated.name} ${firstCompletion ? 'completed' : 'updated'} their profile` });
    if (firstCompletion) {
      await notifyManagers(tx, student.tenantId, student.propertyId, 'students', { type: 'profile_completed', title: 'Profile completed', body: `${updated.name} completed their profile and is ready to be activated.`, link: `/students/${student.id}` });
    }
    return updated;
  });
  return c.json({ student: publicStudent(row) });
});

r.get('/profile/identity', async (c) => {
  const student = await currentStudent(c);
  return c.json({ aadhaar: student.aadhaarEnc ? decrypt(student.aadhaarEnc) : null, altIdType: student.altIdType, altIdNumber: student.altIdEnc ? decrypt(student.altIdEnc) : null });
});

r.get('/room', async (c) => {
  const student = await currentStudent(c);
  const db = c.get('db');
  const [property] = await db.select().from(properties).where(eq(properties.id, student.propertyId)).limit(1);
  const [room] = student.bedId
    ? await db.select({ roomNumber: rooms.number, bedNumber: beds.number, roomId: rooms.id, floorName: floors.name, buildingName: buildings.name, capacity: rooms.capacity })
        .from(beds).innerJoin(rooms, eq(rooms.id, beds.roomId)).innerJoin(floors, eq(floors.id, rooms.floorId)).innerJoin(buildings, eq(buildings.id, floors.buildingId))
        .where(eq(beds.id, student.bedId)).limit(1)
    : [null];
  const history = await db.select().from(allocations).where(eq(allocations.studentId, student.id)).orderBy(desc(allocations.createdAt));
  return c.json({
    room,
    joiningDate: student.joiningDate,
    monthlyRent: student.monthlyRent,
    history,
    property: {
      name: property.name, address: property.address, phone: property.phone, email: property.email, facilities: property.facilities, foodAvailable: property.foodAvailable, foodDetails: property.foodDetails,
      rules: property.rules, checkinPolicy: property.checkinPolicy, checkoutPolicy: property.checkoutPolicy,
    },
  });
});

r.get('/invoices', async (c) => {
  const student = await currentStudent(c);
  const db = c.get('db');
  await syncOverdue(db, todayIST(), student.tenantId);
  const rows = await db.select().from(invoices).where(eq(invoices.studentId, student.id)).orderBy(desc(invoices.period));
  return c.json({ invoices: rows });
});

r.get('/payment-info', async (c) => {
  const student = await currentStudent(c);
  const [p] = await c.get('db').select().from(properties).where(eq(properties.id, student.propertyId)).limit(1);
  return c.json({ upiId: p.upiId, upiQrFileId: p.upiQrFileId, upiAccountHolder: p.upiAccountHolder, paymentInstructions: p.paymentInstructions, paymentSubmissionsEnabled: p.paymentSubmissionsEnabled, pgName: p.name });
});

r.get('/payments', async (c) => {
  const student = await currentStudent(c);
  const rows = await c.get('db')
    .select({ payment: payments, invoiceNumber: invoices.number, invoicePeriod: invoices.period, receiptId: receipts.id, receiptNumber: receipts.number })
    .from(payments).leftJoin(invoices, eq(invoices.id, payments.invoiceId)).leftJoin(receipts, eq(receipts.paymentId, payments.id))
    .where(eq(payments.studentId, student.id)).orderBy(desc(payments.createdAt));
  return c.json({ payments: rows.map((row) => ({ ...row.payment, invoiceNumber: row.invoiceNumber, invoicePeriod: row.invoicePeriod, receiptId: row.receiptId, receiptNumber: row.receiptNumber })) });
});

// A submission is only a claim. Nothing counts as collected until the owner approves it.
r.post('/payments', async (c) => {
  const student = await currentStudent(c);
  const input = await parseBody(c, studentPaymentSchema);
  const db = c.get('db');
  const user = c.get('user');
  const [property] = await db.select().from(properties).where(eq(properties.id, student.propertyId)).limit(1);
  if (!property.paymentSubmissionsEnabled) throw invalid('Your PG is not accepting payment submissions here right now. Please contact the manager.');
  if (input.paymentDate > todayIST()) throw invalid('Payment date cannot be in the future');

  const [file] = await db.select().from(files).where(and(eq(files.id, input.screenshotFileId), eq(files.uploadedByUserId, user.id))).limit(1);
  if (!file) throw notFound('Screenshot');
  if (input.kind === 'rent') {
    const [invoice] = await db.select().from(invoices).where(and(eq(invoices.id, input.invoiceId!), eq(invoices.studentId, student.id))).limit(1);
    if (!invoice) throw notFound('Invoice');
    if (invoice.status === 'cancelled') throw invalid('This invoice has been cancelled');
    if (invoice.status === 'paid') throw invalid('This invoice is already paid');
    if (input.amount > invoice.total - invoice.paid) throw invalid(`The amount is more than the balance of ${formatINR((invoice.total - invoice.paid))} on this invoice`);
  }
  const utr = input.utr.toUpperCase();
  const duplicate = await db.select({ id: payments.id }).from(payments)
    .where(and(eq(payments.tenantId, student.tenantId), eq(payments.utr, utr), inArray(payments.status, ['pending_verification', 'approved', 'partially_paid']))).limit(1);
  if (duplicate.length) throw conflict('A payment with this UTR/reference number has already been submitted');

  try {
    const row = await db.transaction(async (tx) => {
      const [created] = await tx.insert(payments).values({
        tenantId: student.tenantId, propertyId: student.propertyId, studentId: student.id,
        invoiceId: input.kind === 'rent' ? input.invoiceId : null,
        kind: input.kind, status: 'pending_verification', amount: input.amount, method: 'upi', utr, paymentDate: input.paymentDate,
        screenshotFileId: input.screenshotFileId, submittedByUserId: user.id,
      }).returning();
      await tx.insert(paymentEvents).values({ paymentId: created.id, action: 'submitted', amount: input.amount, actorUserId: user.id });
      await notifyManagers(tx, student.tenantId, student.propertyId, 'payments', { type: 'payment_submitted', title: 'Payment waiting for verification', body: `${student.name} submitted ${formatINR(input.amount)} with UTR ${utr}.`, link: `/payments/${created.id}` });
      await logActivity(tx, user, { action: 'payment.submitted', propertyId: student.propertyId, entityType: 'payment', entityId: created.id, summary: `${student.name} submitted ${formatINR(input.amount)}` });
      return created;
    });
    return c.json({ payment: row }, 201);
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict('A payment with this UTR/reference number has already been submitted');
    throw error;
  }
});

r.get('/complaints', async (c) => {
  const student = await currentStudent(c);
  const rows = await c.get('db').select().from(complaints).where(eq(complaints.studentId, student.id)).orderBy(desc(complaints.createdAt));
  return c.json({ complaints: rows });
});

r.post('/complaints', async (c) => {
  const student = await currentStudent(c);
  const input = await parseBody(c, complaintSchema);
  const db = c.get('db');
  if (input.photoFileId) {
    const [file] = await db.select().from(files).where(and(eq(files.id, input.photoFileId), eq(files.uploadedByUserId, c.get('user').id))).limit(1);
    if (!file) throw notFound('Photo');
  }
  const row = await db.transaction(async (tx) => {
    const [created] = await tx.insert(complaints).values({ ...input, tenantId: student.tenantId, propertyId: student.propertyId, studentId: student.id }).returning();
    await notifyManagers(tx, student.tenantId, student.propertyId, 'complaints', { type: 'complaint_created', title: `New ${input.category} complaint`, body: `${student.name}: ${input.description.slice(0, 100)}`, link: `/complaints/${created.id}` });
    await logActivity(tx, c.get('user'), { action: 'complaint.created', propertyId: student.propertyId, entityType: 'student', entityId: student.id, summary: `${student.name} raised a ${input.category} complaint` });
    return created;
  });
  return c.json({ complaint: row }, 201);
});

async function loadOwnComplaint(c: Ctx) {
  const student = await currentStudent(c);
  const [row] = await c.get('db').select().from(complaints).where(and(eq(complaints.id, c.req.param('id')!), eq(complaints.studentId, student.id))).limit(1);
  if (!row) throw notFound('Complaint');
  return { row, student };
}

r.get('/complaints/:id', async (c) => {
  const { row } = await loadOwnComplaint(c);
  const comments = await c.get('db')
    .select({ id: complaintComments.id, body: complaintComments.body, statusChange: complaintComments.statusChange, createdAt: complaintComments.createdAt, authorName: users.name, authorRole: users.role })
    .from(complaintComments).innerJoin(users, eq(users.id, complaintComments.userId))
    .where(eq(complaintComments.complaintId, row.id)).orderBy(asc(complaintComments.createdAt));
  return c.json({ complaint: row, comments });
});

r.post('/complaints/:id/comments', async (c) => {
  const { row, student } = await loadOwnComplaint(c);
  const { body } = await parseBody(c, commentSchema);
  await c.get('db').transaction(async (tx) => {
    await tx.insert(complaintComments).values({ complaintId: row.id, userId: c.get('user').id, body });
    await notifyManagers(tx, student.tenantId, student.propertyId, 'complaints', { type: 'complaint_comment', title: 'Student replied on a complaint', body: `${student.name}: ${body.slice(0, 100)}`, link: `/complaints/${row.id}` });
  });
  return c.json({ ok: true }, 201);
});

r.get('/announcements', async (c) => {
  const student = await currentStudent(c);
  const rows = await c.get('db').select().from(announcements).where(eq(announcements.propertyId, student.propertyId)).orderBy(desc(announcements.createdAt)).limit(100);
  return c.json({ announcements: rows });
});

export default r;
