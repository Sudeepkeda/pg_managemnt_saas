import { addDays, addMonthsToPeriod, periodOf, todayIST } from '@pg/shared';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { invoices, students, tenants } from '../src/db/schema';
import { runDailyJobs } from '../src/services/jobs';
import { addStudent, createHarness, nextPhone, ok, pngForm, setupOwner, utr, type Harness } from './helpers';

const today = todayIST();
const period = periodOf(today);

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});

/** Due on the last day of the month (31 is clamped), so this month's invoice is never overdue whatever day the tests run. */
const dueAtMonthEnd = (studentId: string) => h.db.update(students).set({ rentDueDay: 31 }).where(eq(students.id, studentId));

const PROFILE = {
  name: 'Asha Rao', dob: '2003-04-05', gender: 'Female', permanentAddress: '12 MG Road', city: 'Pune', state: 'Maharashtra', occupation: 'Student', institution: 'COEP',
  guardianName: 'R Rao', guardianPhone: '9876543210', emergencyContact: '9876543211', emergencyRelation: 'Father',
};

async function submitProof(token: string, invoiceId: string | null, amount: number, kind = 'rent', code = utr()) {
  const { file } = await ok(h.call('POST', '/files', token, pngForm()), 201);
  return h.call('POST', '/portal/payments', token, { kind, invoiceId, amount, utr: code, paymentDate: today, screenshotFileId: file.id });
}

async function generate(owner: { token: string; property: { id: string } }, p = period) {
  return ok(h.call('POST', '/invoices/generate', owner.token, { propertyId: owner.property.id, period: p }));
}

const invoiceOf = async (token: string, studentId: string, p = period) => {
  const { invoices: rows } = await ok(h.call('GET', `/invoices?studentId=${studentId}&period=${p}`, token));
  return rows[0];
};

describe('student onboarding', () => {
  it('moves through the registration statuses', async () => {
    const owner = await setupOwner(h, 'Onboard');
    const phone = nextPhone();
    const { student, inviteUrl } = await ok(h.call('POST', '/students', owner.token, { propertyId: owner.property.id, name: 'Asha', phone, joiningDate: today, bedId: owner.bedIds[0], monthlyRent: 900000 }), 201);
    expect(student.status).toBe('invitation_sent');

    const token = inviteUrl.split('/').pop();
    const invite = await ok(h.call('GET', `/auth/invite/${token}`));
    expect(invite.phoneMasked).toBe(`******${phone.slice(-4)}`);
    expect(JSON.stringify(invite)).not.toContain(phone);

    const { devCode } = await ok(h.call('POST', `/auth/invite/${token}/otp`));
    expect((await h.call('POST', `/auth/invite/${token}/verify`, null, { code: devCode === '000000' ? '000001' : '000000' })).status).toBe(400);
    const session = await ok(h.call('POST', `/auth/invite/${token}/verify`, null, { code: devCode }));
    expect(session.student.status).toBe('profile_incomplete');

    await ok(h.call('PATCH', '/portal/profile', session.token, { ...PROFILE, aadhaar: '234567890123' }));
    const detail = await ok(h.call('GET', `/students/${student.id}`, owner.token));
    expect(detail.student.status).toBe('profile_completed');
    expect(detail.student.aadhaarLast4).toBe('0123');
    expect(JSON.stringify(detail)).not.toContain('234567890123');
    expect(detail.student.aadhaarEnc).toBeUndefined();

    const identity = await ok(h.call('GET', `/students/${student.id}/identity`, owner.token));
    expect(identity.aadhaar).toBe('234567890123');

    await ok(h.call('POST', `/students/${student.id}/activate`, owner.token));
    expect((await ok(h.call('GET', `/students/${student.id}`, owner.token))).student.status).toBe('active');
  });

  it('counts an OTP login as accepting the invitation, for students on the mobile app', async () => {
    const owner = await setupOwner(h, 'OtpInvite');
    const phone = nextPhone();
    await ok(h.call('POST', '/students', owner.token, { propertyId: owner.property.id, name: 'M', phone, joiningDate: today, bedId: owner.bedIds[0], monthlyRent: 100 }), 201);
    const { devCode } = await ok(h.call('POST', '/auth/otp/request', null, { phone }));
    const session = await ok(h.call('POST', '/auth/otp/verify', null, { phone, code: devCode }));
    expect(session.student.status).toBe('profile_incomplete');
  });

  it('enforces mandatory ID only when the owner requires it', async () => {
    const owner = await setupOwner(h, 'IdCheck');
    const s = await addStudent(h, owner);
    await ok(h.call('PATCH', `/properties/${owner.property.id}/settings`, owner.token, { requireIdProof: true }));
    const refused = await h.call('PATCH', '/portal/profile', s.token, PROFILE);
    expect(refused.status).toBe(422);
    await ok(h.call('PATCH', '/portal/profile', s.token, { ...PROFILE, altIdType: 'PAN', altIdNumber: 'ABCDE1234F' }));
  });

  it('refuses an occupied bed and a duplicate current phone', async () => {
    const owner = await setupOwner(h, 'BedRules');
    const s = await addStudent(h, owner, 0);
    const taken = await h.call('POST', '/students', owner.token, { propertyId: owner.property.id, name: 'B', phone: nextPhone(), joiningDate: today, bedId: owner.bedIds[0], monthlyRent: 100 });
    expect(taken.status).toBe(422);
    const dup = await h.call('POST', '/students', owner.token, { propertyId: owner.property.id, name: 'C', phone: s.phone, joiningDate: today, bedId: owner.bedIds[1], monthlyRent: 100 });
    expect(dup.status).toBe(409);
    // The failed attempt must not have taken the second bed.
    const { beds } = await ok(h.call('GET', `/beds/vacant?propertyId=${owner.property.id}`, owner.token));
    expect(beds.map((b: any) => b.id)).toContain(owner.bedIds[1]);
  });

  it('invalidates the old link when an invitation is resent', async () => {
    const owner = await setupOwner(h, 'Resend');
    const { student, inviteUrl } = await ok(h.call('POST', '/students', owner.token, { propertyId: owner.property.id, name: 'R', phone: nextPhone(), joiningDate: today, bedId: owner.bedIds[0], monthlyRent: 100 }), 201);
    await ok(h.call('POST', `/students/${student.id}/invite`, owner.token));
    expect((await h.call('GET', `/auth/invite/${inviteUrl.split('/').pop()}`)).status).toBe(404);
  });
});

describe('rent invoices', () => {
  it('never creates a duplicate invoice for a month, even in parallel', async () => {
    const owner = await setupOwner(h, 'NoDupes');
    const s = await addStudent(h, owner);
    const first = await generate(owner);
    expect(first.created).toBe(1);
    const again = await generate(owner);
    expect(again).toMatchObject({ created: 0, skipped: 1 });
    await Promise.all([generate(owner), generate(owner), runDailyJobs(h.db)]);
    const rows = await h.db.select().from(invoices).where(eq(invoices.studentId, s.student.id));
    expect(rows.filter((r) => r.period === period)).toHaveLength(1);
  });

  it('allows a new invoice for a month only after the old one is cancelled with a reason', async () => {
    const owner = await setupOwner(h, 'Cancel');
    const s = await addStudent(h, owner);
    await generate(owner);
    const invoice = await invoiceOf(owner.token, s.student.id);
    expect((await h.call('POST', `/invoices/${invoice.id}/cancel`, owner.token, {})).status).toBe(422);
    await ok(h.call('POST', `/invoices/${invoice.id}/cancel`, owner.token, { reason: 'Wrong rent' }));
    expect((await generate(owner)).created).toBe(1);
  });

  it('prorates a mid-month joiner', async () => {
    const owner = await setupOwner(h, 'Prorate');
    const target = addMonthsToPeriod(period, 1);
    const s = await addStudent(h, owner, 0, { joiningDate: `${target}-16` });
    await generate(owner, target);
    const invoice = await invoiceOf(owner.token, s.student.id, target);
    expect(invoice.total).toBeGreaterThan(0);
    expect(invoice.total).toBeLessThan(900000);
    expect(invoice.total % 100).toBe(0);
  });

  it('applies charges, discounts and late fees', async () => {
    const owner = await setupOwner(h, 'Charges');
    const s = await addStudent(h, owner);
    await generate(owner);
    const invoice = await invoiceOf(owner.token, s.student.id);
    await ok(h.call('POST', `/invoices/${invoice.id}/items`, owner.token, { type: 'electricity', amount: 50000 }), 201);
    const { invoice: after } = await ok(h.call('POST', `/invoices/${invoice.id}/items`, owner.token, { type: 'discount', amount: 20000 }), 201);
    expect(after.total).toBe(930000);
    expect((await h.call('POST', `/invoices/${invoice.id}/items`, owner.token, { type: 'discount', amount: 99999999 })).status).toBe(422);

    await h.db.update(invoices).set({ status: 'overdue', dueDate: addDays(today, -30) }).where(eq(invoices.id, invoice.id));
    await ok(h.call('PATCH', `/properties/${owner.property.id}/settings`, owner.token, { lateFeeAmount: 10000, lateFeeAfterDays: 2 }));
    expect((await ok(h.call('POST', '/invoices/apply-late-fees', owner.token, { propertyId: owner.property.id }))).applied).toBe(1);
    expect((await ok(h.call('POST', '/invoices/apply-late-fees', owner.token, { propertyId: owner.property.id }))).applied).toBe(0);
    const detail = await ok(h.call('GET', `/invoices/${invoice.id}`, owner.token));
    expect(detail.invoice.total).toBe(940000);
    expect(detail.invoice.status).toBe('overdue');
  });

  it('records brought-forward balances without double counting them', async () => {
    const owner = await setupOwner(h, 'Carry');
    const s = await addStudent(h, owner);
    await generate(owner);
    const next = addMonthsToPeriod(period, 1);
    await generate(owner, next);
    const invoice = await invoiceOf(owner.token, s.student.id, next);
    expect(invoice.broughtForward).toBe(900000);
    expect(invoice.total).toBe(900000);
    const detail = await ok(h.call('GET', `/students/${s.student.id}`, owner.token));
    expect(detail.outstanding).toBe(1800000);
  });
});

describe('UPI payment verification', () => {
  it('does not count a student claim as collected until the owner approves it', async () => {
    const owner = await setupOwner(h, 'Claim');
    const s = await addStudent(h, owner);
    await dueAtMonthEnd(s.student.id);
    await generate(owner);
    const invoice = await invoiceOf(owner.token, s.student.id);

    const claim = await ok(submitProof(s.token, invoice.id, 900000), 201);
    expect(claim.payment.status).toBe('pending_verification');
    const before = await ok(h.call('GET', `/invoices/${invoice.id}`, owner.token));
    expect(before.invoice).toMatchObject({ paid: 0, status: 'unpaid' });
    const dashBefore = await ok(h.call('GET', '/dashboard', owner.token));
    expect(dashBefore.rentCollected).toBe(0);
    expect(dashBefore.awaitingApproval).toEqual({ count: 1, amount: 900000 });

    const { receipt } = await ok(h.call('POST', `/payments/${claim.payment.id}/approve`, owner.token, {}));
    const after = await ok(h.call('GET', `/invoices/${invoice.id}`, owner.token));
    expect(after.invoice).toMatchObject({ paid: 900000, status: 'paid' });
    expect(receipt.number).toMatch(/^RCT-/);
    expect(receipt.snapshot.outstandingBalance).toBe(0);
    expect((await ok(h.call('GET', '/dashboard', owner.token))).rentCollected).toBe(900000);
    expect((await h.call('POST', `/payments/${claim.payment.id}/approve`, owner.token, {})).status).toBe(422);
  });

  it('marks partial approval and keeps a history of decisions', async () => {
    const owner = await setupOwner(h, 'Partial');
    const s = await addStudent(h, owner);
    await dueAtMonthEnd(s.student.id);
    await generate(owner);
    const invoice = await invoiceOf(owner.token, s.student.id);
    const claim = await ok(submitProof(s.token, invoice.id, 900000), 201);
    await ok(h.call('POST', `/payments/${claim.payment.id}/approve`, owner.token, { approvedAmount: 400000 }));
    const detail = await ok(h.call('GET', `/payments/${claim.payment.id}`, owner.token));
    expect(detail.payment.status).toBe('partially_paid');
    expect(detail.events.map((e: any) => e.action)).toEqual(['submitted', 'approved']);
    expect((await invoiceOf(owner.token, s.student.id)).status).toBe('partial');
    expect((await h.call('POST', `/payments/${claim.payment.id}/reject`, owner.token, { reason: 'x' })).status).toBe(422);
  });

  it('rejects with a reason, and lets the same UTR be resubmitted afterwards', async () => {
    const owner = await setupOwner(h, 'Reject');
    const s = await addStudent(h, owner);
    await generate(owner);
    const invoice = await invoiceOf(owner.token, s.student.id);
    const code = utr();
    const claim = await ok(submitProof(s.token, invoice.id, 900000, 'rent', code), 201);
    expect((await submitProof(s.token, invoice.id, 900000, 'rent', code)).status).toBe(409);
    expect((await h.call('POST', `/payments/${claim.payment.id}/reject`, owner.token, {})).status).toBe(422);
    await ok(h.call('POST', `/payments/${claim.payment.id}/reject`, owner.token, { reason: 'Not found in bank statement' }));
    expect((await invoiceOf(owner.token, s.student.id)).paid).toBe(0);
    const { notifications } = await ok(h.call('GET', '/notifications', s.token));
    expect(notifications.some((n: any) => n.type === 'payment_rejected' && n.body.includes('Not found'))).toBe(true);
    await ok(submitProof(s.token, invoice.id, 900000, 'rent', code), 201);
  });

  it('refuses a claim or approval above the invoice balance', async () => {
    const owner = await setupOwner(h, 'Over');
    const s = await addStudent(h, owner);
    await generate(owner);
    const invoice = await invoiceOf(owner.token, s.student.id);
    expect((await submitProof(s.token, invoice.id, 900001)).status).toBe(422);
    const a = await ok(submitProof(s.token, invoice.id, 900000), 201);
    const b = await ok(submitProof(s.token, invoice.id, 900000), 201);
    await ok(h.call('POST', `/payments/${a.payment.id}/approve`, owner.token, {}));
    expect((await h.call('POST', `/payments/${b.payment.id}/approve`, owner.token, {})).status).toBe(422);
  });

  it('respects the owner turning submissions off', async () => {
    const owner = await setupOwner(h, 'Off');
    const s = await addStudent(h, owner);
    await generate(owner);
    const invoice = await invoiceOf(owner.token, s.student.id);
    await ok(h.call('PATCH', `/properties/${owner.property.id}/settings`, owner.token, { paymentSubmissionsEnabled: false }));
    expect((await submitProof(s.token, invoice.id, 100)).status).toBe(422);
  });

  it('reverses an approved payment, reopening the invoice and voiding the receipt', async () => {
    const owner = await setupOwner(h, 'Reverse');
    const s = await addStudent(h, owner);
    await generate(owner);
    const invoice = await invoiceOf(owner.token, s.student.id);
    const { payment, receipt } = await ok(h.call('POST', '/payments', owner.token, { studentId: s.student.id, kind: 'rent', invoiceId: invoice.id, amount: 900000, method: 'cash', paymentDate: today }), 201);
    await ok(h.call('POST', `/payments/${payment.id}/reverse`, owner.token, { reason: 'Cheque bounced' }));
    expect((await invoiceOf(owner.token, s.student.id)).paid).toBe(0);
    const { receipt: voided } = await ok(h.call('GET', `/receipts/${receipt.id}`, owner.token));
    expect(voided.voidedAt).not.toBeNull();
    expect((await h.call('POST', `/payments/${payment.id}/reverse`, owner.token, { reason: 'again' })).status).toBe(422);
  });

  it('downloads receipts as a real PDF and finds them by number', async () => {
    const owner = await setupOwner(h, 'Pdf');
    const s = await addStudent(h, owner);
    await generate(owner);
    const invoice = await invoiceOf(owner.token, s.student.id);
    const { receipt } = await ok(h.call('POST', '/payments', owner.token, { studentId: s.student.id, kind: 'rent', invoiceId: invoice.id, amount: 400000, method: 'upi', utr: utr(), paymentDate: today }), 201);
    const { res } = await h.call('GET', `/receipts/${receipt.id}/pdf`, s.token);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(await res.arrayBuffer()).subarray(0, 4).toString()).toBe('%PDF');
    const found = await ok(h.call('GET', `/receipts?q=${receipt.number}`, owner.token));
    expect(found.receipts).toHaveLength(1);
  });
});

describe('advances', () => {
  it('lists advances separately from rent and applies them to an invoice', async () => {
    const owner = await setupOwner(h, 'Advance');
    const s = await addStudent(h, owner);
    await dueAtMonthEnd(s.student.id);
    await generate(owner);
    await ok(h.call('POST', '/payments', owner.token, { studentId: s.student.id, kind: 'advance', amount: 500000, method: 'cash', paymentDate: today }), 201);

    const dash = await ok(h.call('GET', '/dashboard', owner.token));
    expect(dash.advances.total).toBe(500000);
    expect(dash.rentCollected).toBe(0);
    const { advances, totalHeld } = await ok(h.call('GET', '/payments/advances', owner.token));
    expect(advances).toHaveLength(1);
    expect(totalHeld).toBe(500000);

    const invoice = await invoiceOf(owner.token, s.student.id);
    expect((await h.call('POST', `/invoices/${invoice.id}/apply-advance`, owner.token, { amount: 600000 })).status).toBe(422);
    const { invoice: after } = await ok(h.call('POST', `/invoices/${invoice.id}/apply-advance`, owner.token, { amount: 500000 }));
    expect(after).toMatchObject({ paid: 500000, status: 'partial' });
    expect((await ok(h.call('GET', '/dashboard', owner.token))).advances.total).toBe(0);
  });
});

describe('checkout and deposits', () => {
  async function fundedStudent(name: string) {
    const owner = await setupOwner(h, name);
    const s = await addStudent(h, owner);
    await ok(h.call('POST', '/payments', owner.token, { studentId: s.student.id, kind: 'deposit', amount: 1000000, method: 'cash', paymentDate: today }), 201);
    return { owner, s };
  }

  it('settles dues and damages from the deposit, frees the bed and locks the account', async () => {
    const { owner, s } = await fundedStudent('Checkout');
    const body = { leavingDate: today, charges: [{ description: 'Cleaning', amount: 50000 }], damages: [{ description: 'Broken chair', amount: 100000 }] };
    await generate(owner);
    const preview = await ok(h.call('POST', `/students/${s.student.id}/checkout/preview`, owner.token, body));
    expect(preview.statement.depositHeld).toBe(1000000);
    // Preview must not change anything.
    expect((await ok(h.call('GET', `/students/${s.student.id}`, owner.token))).student.status).not.toBe('checked_out');

    const { statement: st } = preview;
    await ok(h.call('POST', `/students/${s.student.id}/checkout`, owner.token, body), 201);
    const detail = await ok(h.call('GET', `/students/${s.student.id}`, owner.token));
    expect(detail.student.status).toBe('checked_out');
    expect(detail.student.bedId).toBeNull();
    expect(detail.settlements[0].statement.refundable).toBe(st.refundable);
    expect(st.refundable).toBe(Math.max(0, 1000000 - 100000 - st.outstanding));
    expect(detail.outstanding).toBe(st.amountDue);
    const { beds } = await ok(h.call('GET', `/beds/vacant?propertyId=${owner.property.id}`, owner.token));
    expect(beds.map((b: any) => b.id)).toContain(owner.bedIds[0]);

    // The student's session and login are gone.
    expect((await h.call('GET', '/portal/dashboard', s.token)).status).toBe(401);

    // The refund is capped at the settled amount and recorded with its date.
    const deposit = await ok(h.call('GET', `/students/${s.student.id}/deposit`, owner.token));
    expect(deposit.refundable).toBe(st.refundable);
    expect((await h.call('POST', `/students/${s.student.id}/deposit/transactions`, owner.token, { type: 'refund', amount: st.refundable + 100, date: today })).status).toBe(422);
    if (st.refundable > 0) {
      await ok(h.call('POST', `/students/${s.student.id}/deposit/transactions`, owner.token, { type: 'refund', amount: st.refundable, date: today }), 201);
      expect((await ok(h.call('GET', `/students/${s.student.id}/deposit`, owner.token))).refundable).toBe(0);
    }
    const pdf = await h.call('GET', `/students/${s.student.id}/settlement.pdf`, owner.token);
    expect(pdf.res.headers.get('content-type')).toBe('application/pdf');
  });

  it('reports money owed when dues exceed the deposit, and keeps it collectable', async () => {
    const owner = await setupOwner(h, 'Owes');
    const s = await addStudent(h, owner);
    await generate(owner);
    const next = addMonthsToPeriod(period, 1);
    const lastDay = `${next}-20`;
    const body = { leavingDate: lastDay, charges: [], damages: [{ description: 'Door', amount: 300000 }] };
    await ok(h.call('POST', `/students/${s.student.id}/checkout`, owner.token, body), 201);
    const detail = await ok(h.call('GET', `/students/${s.student.id}`, owner.token));
    const st = detail.settlements[0].statement;
    expect(st.refundable).toBe(0);
    expect(st.amountDue).toBeGreaterThan(300000);
    expect(detail.outstanding).toBe(st.amountDue);
  });

  it('corrects a full-month invoice down to the days actually stayed', async () => {
    const owner = await setupOwner(h, 'Midmonth');
    const s = await addStudent(h, owner);
    const next = addMonthsToPeriod(period, 1);
    await generate(owner, next);
    await ok(h.call('POST', `/students/${s.student.id}/checkout`, owner.token, { leavingDate: `${next}-10`, charges: [], damages: [] }), 201);
    const invoice = await invoiceOf(owner.token, s.student.id, next);
    expect(invoice.total).toBeLessThan(900000);
    expect(invoice.total).toBeGreaterThan(0);
  });

  it('blocks checkout while a payment is waiting for verification', async () => {
    const owner = await setupOwner(h, 'Pending');
    const s = await addStudent(h, owner);
    await generate(owner);
    const invoice = await invoiceOf(owner.token, s.student.id);
    await ok(submitProof(s.token, invoice.id, 100000), 201);
    expect((await h.call('POST', `/students/${s.student.id}/checkout`, owner.token, { leavingDate: today, charges: [], damages: [] })).status).toBe(422);
  });

  it('caps deductions at the deposit held', async () => {
    const { owner, s } = await fundedStudent('Cap');
    expect((await h.call('POST', `/students/${s.student.id}/deposit/transactions`, owner.token, { type: 'deduction', amount: 1000001, date: today })).status).toBe(422);
    await ok(h.call('POST', `/students/${s.student.id}/deposit/transactions`, owner.token, { type: 'deduction', amount: 200000, date: today, description: 'Lost key' }), 201);
    expect((await ok(h.call('GET', `/students/${s.student.id}/deposit`, owner.token))).held).toBe(800000);
  });

  it('transfers between beds and keeps the history', async () => {
    const owner = await setupOwner(h, 'Transfer');
    const s = await addStudent(h, owner, 0);
    await ok(h.call('POST', `/students/${s.student.id}/allocate`, owner.token, { bedId: owner.bedIds[1] }));
    const detail = await ok(h.call('GET', `/students/${s.student.id}`, owner.token));
    expect(detail.history.map((a: any) => a.reason).sort()).toEqual(['check_in', 'transfer']);
    const structure = await ok(h.call('GET', `/structure?propertyId=${owner.property.id}`, owner.token));
    const beds = structure.buildings[0].floors[0].rooms[0].beds;
    expect(beds.find((b: any) => b.id === owner.bedIds[0]).status).toBe('vacant');
    expect(beds.find((b: any) => b.id === owner.bedIds[1]).status).toBe('occupied');
    expect((await h.call('PATCH', `/beds/${owner.bedIds[1]}`, owner.token, { status: 'maintenance' })).status).toBe(422);
    await ok(h.call('PATCH', `/beds/${owner.bedIds[0]}`, owner.token, { status: 'maintenance' }));
    expect((await ok(h.call('GET', `/structure?propertyId=${owner.property.id}`, owner.token))).summary.maintenance).toBe(1);
  });
});

describe('tenant isolation', () => {
  it('keeps every record out of reach of another owner and another student', async () => {
    const a = await setupOwner(h, 'TenantA');
    const b = await setupOwner(h, 'TenantB');
    const sa = await addStudent(h, a, 0);
    const sa2 = await addStudent(h, a, 1);
    const sb = await addStudent(h, b, 0);
    await generate(a);
    const invoice = await invoiceOf(a.token, sa.student.id);
    const claim = await ok(submitProof(sa.token, invoice.id, 100000), 201);
    const { receipt } = await ok(h.call('POST', `/payments/${claim.payment.id}/approve`, a.token, {}));
    const upload = await ok(h.call('POST', '/files', sa.token, pngForm()), 201);
    const complaint = await ok(h.call('POST', '/portal/complaints', sa.token, { category: 'Plumbing', description: 'Leak' }), 201);

    const outsiderReads = [
      `/properties/${a.property.id}`, `/students/${sa.student.id}`, `/students/${sa.student.id}/identity`, `/students/${sa.student.id}/deposit`,
      `/invoices/${invoice.id}`, `/payments/${claim.payment.id}`, `/receipts/${receipt.id}`, `/receipts/${receipt.id}/pdf`, `/files/${upload.file.id}`, `/complaints/${complaint.complaint.id}`,
      `/structure?propertyId=${a.property.id}`, `/students?propertyId=${a.property.id}`, `/dashboard?propertyId=${a.property.id}`,
    ];
    for (const path of outsiderReads) {
      expect((await h.call('GET', path, b.token)).status, `owner B reading ${path}`).toBe(404);
    }
    const outsiderWrites: [string, unknown][] = [
      [`/payments/${claim.payment.id}/reverse`, { reason: 'x' }], [`/invoices/${invoice.id}/items`, { type: 'other', amount: 100 }],
      [`/students/${sa.student.id}/activate`, {}], [`/invoices/generate`, { propertyId: a.property.id, period }],
    ];
    for (const [path, body] of outsiderWrites) {
      expect((await h.call('POST', path, b.token, body)).status, `owner B writing ${path}`).toBe(404);
    }
    expect((await h.call('PATCH', `/beds/${a.bedIds[0]}`, b.token, { rent: 1 })).status).toBe(404);

    // Lists show nothing from the other tenant.
    expect((await ok(h.call('GET', '/students', b.token))).students.map((s: any) => s.id)).toEqual([sb.student.id]);

    // A student cannot reach another student's records, even in the same PG.
    for (const path of [`/invoices/${invoice.id}`, `/receipts/${receipt.id}`, `/receipts/${receipt.id}/pdf`, `/files/${upload.file.id}`, `/portal/complaints/${complaint.complaint.id}`]) {
      expect((await h.call('GET', path, sa2.token)).status, `other student reading ${path}`).toBe(404);
    }
    for (const path of ['/students', '/dashboard', '/payments', '/properties', '/expenses', '/staff', '/admin/dashboard', '/structure', '/deposits']) {
      expect((await h.call('GET', path, sa.token)).status, `student reading ${path}`).toBe(403);
    }
    expect((await h.call('GET', '/admin/tenants', a.token)).status).toBe(403);
    // A student cannot use someone else's upload as their proof.
    const stolen = await h.call('POST', '/portal/payments', sa2.token, { kind: 'advance', amount: 100, utr: utr(), paymentDate: today, screenshotFileId: upload.file.id });
    expect(stolen.status).toBe(404);
    // Students can read their own.
    expect((await h.call('GET', `/invoices/${invoice.id}`, sa.token)).status).toBe(200);
    expect((await h.call('GET', `/files/${upload.file.id}`, sa.token)).status).toBe(200);
  });

  it('rejects uploads that are not really images, whatever they claim to be', async () => {
    const owner = await setupOwner(h, 'Upload');
    const form = new FormData();
    form.append('file', new File(['<svg onload="alert(1)"></svg>'], 'x.png', { type: 'image/png' }));
    expect((await h.call('POST', '/files', owner.token, form)).status).toBe(422);
  });
});

describe('subscription lifecycle', () => {
  it('locks out owner, staff and students on expiry until the super admin renews', async () => {
    const owner = await setupOwner(h, 'Expiry');
    const s = await addStudent(h, owner);
    const staffPhone = nextPhone();
    await ok(h.call('POST', '/staff', owner.token, { name: 'Sam', phone: staffPhone, password: 'password123', staffRole: 'Warden', permissions: ['students'], propertyIds: [owner.property.id] }), 201);
    const staff = await ok(h.call('POST', '/auth/login', null, { identifier: staffPhone, password: 'password123' }));

    const expired = addDays(today, -1);
    await ok(h.call('PATCH', `/admin/tenants/${owner.tenantId}/subscription`, h.superToken, { plan: 'monthly', planPrice: 99900, expiresAt: expired }));

    for (const token of [owner.token, staff.token, s.token]) {
      const res = await h.call('GET', '/auth/me', token);
      expect(res.status).toBe(403);
      expect(res.data.code).toBe('SUBSCRIPTION_EXPIRED');
    }
    const login = await h.call('POST', '/auth/login', null, { identifier: owner.phone, password: 'password123' });
    expect(login.data.code).toBe('SUBSCRIPTION_EXPIRED');
    const otp = await ok(h.call('POST', '/auth/otp/request', null, { phone: s.phone }));
    expect((await h.call('POST', '/auth/otp/verify', null, { phone: s.phone, code: otp.devCode })).data.code).toBe('SUBSCRIPTION_EXPIRED');
    expect((await h.call('GET', `/auth/invite/${s.inviteToken}`)).status).toBe(403);

    // The last valid day still works.
    await ok(h.call('PATCH', `/admin/tenants/${owner.tenantId}/subscription`, h.superToken, { plan: 'monthly', planPrice: 99900, expiresAt: today }));
    expect((await h.call('GET', '/auth/me', s.token)).status).toBe(200);

    await ok(h.call('POST', `/admin/tenants/${owner.tenantId}/deactivate`, h.superToken, { reason: 'Non-payment' }));
    const deactivated = await h.call('POST', '/auth/login', null, { identifier: owner.phone, password: 'password123' });
    expect(deactivated.data.code).toBe('ACCOUNT_INACTIVE');

    await ok(h.call('POST', `/admin/tenants/${owner.tenantId}/activate`, h.superToken));
    const again = await ok(h.call('POST', '/auth/login', null, { identifier: owner.phone, password: 'password123' }));
    expect(again.tenant.state).toBe('active');
  });

  it('computes platform metrics, and reminds owners without repeating', async () => {
    const owner = await setupOwner(h, 'Metrics');
    await ok(h.call('PATCH', `/admin/tenants/${owner.tenantId}/subscription`, h.superToken, { plan: 'annual', planPrice: 1200000, expiresAt: addDays(today, 3) }));
    const before = await ok(h.call('GET', '/admin/dashboard', h.superToken));
    expect(before.mrr).toBeGreaterThanOrEqual(100000);
    expect(before.arr).toBe(before.mrr * 12);
    expect(before.renewals.list.some((t: any) => t.id === owner.tenantId)).toBe(true);

    await runDailyJobs(h.db);
    await runDailyJobs(h.db);
    const { notifications } = await ok(h.call('GET', '/notifications', owner.token));
    expect(notifications.filter((n: any) => n.type === 'subscription_expiry')).toHaveLength(1);

    await ok(h.call('POST', `/admin/tenants/${owner.tenantId}/remind`, h.superToken, { message: 'Please renew' }));
    const after = await ok(h.call('GET', '/notifications', owner.token));
    expect(after.notifications.some((n: any) => n.body === 'Please renew')).toBe(true);
    const detail = await ok(h.call('GET', `/admin/tenants/${owner.tenantId}`, h.superToken));
    expect(detail.history.some((e: any) => e.action === 'reminder_sent')).toBe(true);
  });

  it('gives a customer with several PGs a per-PG student list', async () => {
    const owner = await setupOwner(h, 'Multi');
    await addStudent(h, owner, 0);
    const { property: second } = await ok(h.call('POST', '/properties', owner.token, { name: 'Second PG', address: '2 Road', phone: nextPhone(), type: 'boys' }), 201);
    const all = await ok(h.call('GET', `/admin/tenants/${owner.tenantId}/students`, h.superToken));
    expect(all.students).toHaveLength(1);
    const filtered = await ok(h.call('GET', `/admin/tenants/${owner.tenantId}/students?propertyId=${second.id}`, h.superToken));
    expect(filtered.students).toHaveLength(0);
    const detail = await ok(h.call('GET', `/admin/tenants/${owner.tenantId}`, h.superToken));
    expect(detail.properties).toHaveLength(2);
    expect(detail.properties[0].activeStudents).toBe(1);
  });

  it('does not bill an expired account from the scheduled job', async () => {
    const owner = await setupOwner(h, 'NoBill');
    const s = await addStudent(h, owner);
    await h.db.update(tenants).set({ expiresAt: addDays(today, -5), plan: 'monthly' }).where(eq(tenants.id, owner.tenantId));
    await runDailyJobs(h.db);
    expect(await h.db.select().from(invoices).where(eq(invoices.studentId, s.student.id))).toHaveLength(0);
  });
});

describe('staff permissions', () => {
  it('limits staff to granted permissions and assigned properties', async () => {
    const owner = await setupOwner(h, 'Staffing');
    const s = await addStudent(h, owner);
    const { property: second } = await ok(h.call('POST', '/properties', owner.token, { name: 'Other', address: 'X', phone: nextPhone(), type: 'boys' }), 201);
    const phone = nextPhone();
    const { staff } = await ok(h.call('POST', '/staff', owner.token, { name: 'Sam', phone, password: 'password123', staffRole: 'Warden', permissions: ['students'], propertyIds: [owner.property.id] }), 201);
    expect(staff.passwordHash).toBeUndefined();
    const { token, properties } = await ok(h.call('POST', '/auth/login', null, { identifier: phone, password: 'password123' }));
    expect(properties).toHaveLength(1);

    expect((await h.call('GET', `/students/${s.student.id}`, token)).status).toBe(200);
    expect((await h.call('GET', `/properties/${second.id}`, token)).status).toBe(404);
    expect((await h.call('GET', `/students?propertyId=${second.id}`, token)).status).toBe(404);
    expect((await h.call('GET', '/expenses', token)).status).toBe(403);
    expect((await h.call('POST', '/staff', token, {})).status).toBe(403);

    const invoice = await generate(owner).then(() => invoiceOf(owner.token, s.student.id));
    expect((await h.call('POST', '/payments', token, { studentId: s.student.id, kind: 'rent', invoiceId: invoice.id, amount: 100, method: 'cash', paymentDate: today })).status).toBe(403);

    await ok(h.call('PATCH', `/staff/${staff.id}`, owner.token, { active: false }));
    expect((await h.call('GET', '/auth/me', token)).status).toBe(401);
    expect((await h.call('POST', '/auth/login', null, { identifier: phone, password: 'password123' })).data.code).toBe('USER_INACTIVE');
  });

  it('holds staff expenses for approval when the owner enables it', async () => {
    const owner = await setupOwner(h, 'ExpenseFlow');
    await ok(h.call('PATCH', `/properties/${owner.property.id}/settings`, owner.token, { expenseApprovalEnabled: true }));
    const phone = nextPhone();
    await ok(h.call('POST', '/staff', owner.token, { name: 'Acc', phone, password: 'password123', staffRole: 'Accountant', permissions: ['expenses'], propertyIds: [owner.property.id] }), 201);
    const { token } = await ok(h.call('POST', '/auth/login', null, { identifier: phone, password: 'password123' }));
    const { expense } = await ok(h.call('POST', '/expenses', token, { propertyId: owner.property.id, category: 'repairs', amount: 250000, date: today, method: 'cash' }), 201);
    expect(expense.approvalStatus).toBe('pending');
    expect((await ok(h.call('GET', '/dashboard', owner.token))).monthlyExpenses).toBe(0);
    expect((await h.call('POST', `/expenses/${expense.id}/review`, token, { status: 'approved' })).status).toBe(403);
    await ok(h.call('POST', `/expenses/${expense.id}/review`, owner.token, { status: 'approved' }));
    expect((await ok(h.call('GET', '/dashboard', owner.token))).monthlyExpenses).toBe(250000);
  });
});

describe('complaints, announcements and reports', () => {
  it('runs a complaint from open to closed with the student kept informed', async () => {
    const owner = await setupOwner(h, 'Complaints');
    const s = await addStudent(h, owner);
    const { complaint } = await ok(h.call('POST', '/portal/complaints', s.token, { category: 'Electrical', description: 'Fan not working' }), 201);
    expect((await ok(h.call('GET', '/dashboard', owner.token))).pendingComplaintsCount).toBe(1);
    const me = await ok(h.call('GET', '/auth/me', owner.token));
    const assigned = await ok(h.call('PATCH', `/complaints/${complaint.id}`, owner.token, { assignedToUserId: me.user.id }));
    expect(assigned.complaint.status).toBe('assigned');
    await ok(h.call('POST', `/complaints/${complaint.id}/comments`, owner.token, { body: 'Electrician coming tomorrow' }), 201);
    expect((await h.call('PATCH', `/complaints/${complaint.id}`, owner.token, { status: 'resolved' })).status).toBe(422);
    await ok(h.call('PATCH', `/complaints/${complaint.id}`, owner.token, { status: 'resolved', resolution: 'Replaced the fan' }));
    await ok(h.call('PATCH', `/complaints/${complaint.id}`, owner.token, { status: 'closed' }));
    const view = await ok(h.call('GET', `/portal/complaints/${complaint.id}`, s.token));
    expect(view.complaint.status).toBe('closed');
    expect(view.comments.some((m: any) => m.body === 'Electrician coming tomorrow')).toBe(true);
    expect((await ok(h.call('GET', '/dashboard', owner.token))).pendingComplaintsCount).toBe(0);
  });

  it('announces only to students of that PG', async () => {
    const owner = await setupOwner(h, 'Announce');
    const s = await addStudent(h, owner);
    const other = await setupOwner(h, 'AnnounceOther');
    const os = await addStudent(h, other);
    await ok(h.call('POST', '/announcements', owner.token, { propertyId: owner.property.id, category: 'water', title: 'No water at 2pm', body: 'Tank cleaning' }), 201);
    expect((await ok(h.call('GET', '/portal/announcements', s.token))).announcements).toHaveLength(1);
    expect((await ok(h.call('GET', '/portal/announcements', os.token))).announcements).toHaveLength(0);
    expect((await ok(h.call('GET', '/notifications', s.token))).notifications.some((n: any) => n.type === 'announcement')).toBe(true);
  });

  it('keeps advances, deposits and adjustments out of rent and income totals correctly', async () => {
    const owner = await setupOwner(h, 'Reports');
    const s = await addStudent(h, owner);
    await generate(owner);
    const invoice = await invoiceOf(owner.token, s.student.id);
    const pay = (kind: string, amount: number, invoiceId?: string) => ok(h.call('POST', '/payments', owner.token, { studentId: s.student.id, kind, invoiceId, amount, method: 'cash', paymentDate: today }), 201);
    await pay('rent', 300000, invoice.id);
    await pay('advance', 200000);
    await pay('deposit', 500000);
    await ok(h.call('POST', `/invoices/${invoice.id}/apply-advance`, owner.token, { amount: 100000 }));
    await ok(h.call('POST', '/expenses', owner.token, { propertyId: owner.property.id, category: 'food', amount: 150000, date: today, method: 'cash' }), 201);

    const report = await ok(h.call('GET', '/reports/financial', owner.token));
    expect(report).toMatchObject({ rentGenerated: 900000, rentCollected: 400000, advancesReceived: 200000, depositsReceived: 500000, totalExpenses: 150000, partialPayments: 1 });
    const month = report.monthly.find((m: any) => m.period === period);
    // 3,000 rent + 2,000 advance + 5,000 deposit in cash. The 1,000 advance transfer is not new money.
    expect(month).toMatchObject({ income: 1000000, expenses: 150000, net: 850000 });

    const students = await ok(h.call('GET', '/reports/students', owner.token));
    expect(students).toMatchObject({ totalStudents: 1, availableBeds: 3, totalBeds: 4, occupancyRate: 25 });
  });

  it('exports CSV, Excel and PDF, and neutralises spreadsheet formulas', async () => {
    const owner = await setupOwner(h, 'Export');
    await addStudent(h, owner, 0, { name: '=HYPERLINK("http://evil","x")' });
    const csv = await h.call('GET', '/students/export?format=csv', owner.token);
    const text = await csv.res.text();
    expect(text).toContain(`"'=HYPERLINK(""http://evil"",""x"")"`);
    expect(text).not.toContain('aadhaar');
    const xlsx = await h.call('GET', '/students/export?format=xlsx', owner.token);
    expect(Buffer.from(await xlsx.res.arrayBuffer()).subarray(0, 2).toString()).toBe('PK');
    const pdf = await h.call('GET', '/reports/invoices?format=pdf', owner.token);
    expect(Buffer.from(await pdf.res.arrayBuffer()).subarray(0, 4).toString()).toBe('%PDF');
  });
});

describe('auth', () => {
  it('does not reveal whether a phone number is registered', async () => {
    const unknown = await ok(h.call('POST', '/auth/otp/request', null, { phone: nextPhone() }));
    expect(unknown).toEqual({ sent: true });
    expect((await h.call('POST', '/auth/login', null, { identifier: nextPhone(), password: 'nope' })).data.error).toBe('Incorrect phone/email or password');
  });

  it('locks an OTP after too many wrong guesses', async () => {
    const owner = await setupOwner(h, 'OtpLock');
    const s = await addStudent(h, owner);
    const { devCode } = await ok(h.call('POST', '/auth/otp/request', null, { phone: s.phone }));
    const wrong = devCode === '111111' ? '222222' : '111111';
    for (let i = 0; i < 5; i += 1) await h.call('POST', '/auth/otp/verify', null, { phone: s.phone, code: wrong });
    expect((await h.call('POST', '/auth/otp/verify', null, { phone: s.phone, code: devCode })).status).toBe(400);
  });

  it('resets a password by OTP and ends old sessions', async () => {
    const owner = await setupOwner(h, 'Reset');
    const { devCode } = await ok(h.call('POST', '/auth/password/forgot', null, { phone: owner.phone }));
    await ok(h.call('POST', '/auth/password/reset', null, { phone: owner.phone, code: devCode, newPassword: 'newpassword1' }));
    expect((await h.call('GET', '/auth/me', owner.token)).status).toBe(401);
    await ok(h.call('POST', '/auth/login', null, { identifier: owner.phone, password: 'newpassword1' }));
  });

  it('never returns password hashes', async () => {
    const owner = await setupOwner(h, 'NoHash');
    const me = await ok(h.call('GET', '/auth/me', owner.token));
    expect(JSON.stringify(me)).not.toContain('passwordHash');
    const staff = await ok(h.call('GET', '/staff', owner.token));
    expect(JSON.stringify(staff)).not.toContain('passwordHash');
  });
});
