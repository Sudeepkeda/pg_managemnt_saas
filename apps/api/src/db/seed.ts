/**
 * Demo data for local development. Refuses to run in production.
 * Logins (all use the password in DEMO_PASSWORD):
 *   Super admin  admin@pgmanager.test
 *   Owner        owner@pgmanager.test  or 9000000001 (two PGs)
 *   Staff        9000000002
 *   Student      9000000101 (the student also has the OTP login)
 *   Expired      expired@pgmanager.test
 */
import { addDays, addMonthsToPeriod, periodOf, todayIST } from '@pg/shared';
import { eq } from 'drizzle-orm';
import { env } from '../env';
import { hashPassword } from '../lib/crypto';
import { createInvoice, generateInvoicesForProperty, recordOwnerPayment } from '../services/billing';
import { createDb, type Tx } from './client';
import { announcements, beds, buildings, complaints, expenses, floors, invoices, payments, properties, rooms, students, subscriptionEvents, tenants, users } from './schema';

export const DEMO_PASSWORD = 'Demo@12345';

if (env.isProd) throw new Error('The demo seed must not be run in production');

const db = await createDb();
const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, 'admin@pgmanager.test')).limit(1);
if (existing.length) {
  console.log('Demo data already exists. Delete apps/api/.data to start again.');
  process.exit(0);
}

const today = todayIST();
const period = periodOf(today);
const lastPeriod = addMonthsToPeriod(period, -1);
const passwordHash = await hashPassword(DEMO_PASSWORD);

const [admin] = await db.insert(users).values({ role: 'super_admin', name: 'Platform Admin', email: 'admin@pgmanager.test', passwordHash }).returning();

const [tenant] = await db.insert(tenants).values({
  businessName: 'Sunrise Stays', ownerName: 'Ravi Kumar', ownerPhone: '9000000001', ownerEmail: 'owner@pgmanager.test', plan: 'annual', planPrice: 1199900, expiresAt: addDays(today, 200),
  createdAt: new Date(`${addDays(today, -160)}T10:00:00+05:30`),
}).returning();
const [owner] = await db.insert(users).values({ tenantId: tenant.id, role: 'owner', name: 'Ravi Kumar', phone: '9000000001', email: 'owner@pgmanager.test', passwordHash }).returning();
await db.insert(subscriptionEvents).values({ tenantId: tenant.id, action: 'created', plan: 'annual', planPrice: 1199900, expiresAt: tenant.expiresAt, actorUserId: admin.id });

async function makeProperty(name: string, type: string, address: string, roomNumbers: string[], rent: number) {
  const [property] = await db.insert(properties).values({
    tenantId: tenant.id, name, type, address, city: 'Bengaluru', phone: '9000000001', email: 'hello@sunrisestays.test', floorsCount: 2,
    facilities: ['Wi-Fi', 'Washing machine', 'Hot water', 'CCTV', 'Power backup'], foodAvailable: true, foodDetails: 'Breakfast 7:30–9:30, dinner 7:30–9:30',
    rules: 'Gate closes at 11 PM. Visitors are allowed in the common area only.', checkinPolicy: 'Check-in after 10 AM with an ID.', checkoutPolicy: '30 days notice before leaving.',
    ownerDetails: 'Ravi Kumar, 9000000001', upiId: 'sunrisestays@okhdfc', upiAccountHolder: 'Ravi Kumar', paymentInstructions: 'Please pay by the 5th and enter the UTR from your UPI app.',
    lateFeeAmount: 20000, lateFeeAfterDays: 5,
  }).returning();
  const [building] = await db.insert(buildings).values({ tenantId: tenant.id, propertyId: property.id, name: 'Main block' }).returning();
  const [ground] = await db.insert(floors).values({ tenantId: tenant.id, propertyId: property.id, buildingId: building.id, name: 'Ground floor' }).returning();
  const [first] = await db.insert(floors).values({ tenantId: tenant.id, propertyId: property.id, buildingId: building.id, name: 'First floor' }).returning();
  const bedIds: string[] = [];
  for (const [i, number] of roomNumbers.entries()) {
    const [room] = await db.insert(rooms).values({ tenantId: tenant.id, propertyId: property.id, floorId: i < roomNumbers.length / 2 ? ground.id : first.id, number, capacity: 3, defaultRent: rent }).returning();
    for (const letter of ['A', 'B', 'C']) {
      const [bed] = await db.insert(beds).values({ tenantId: tenant.id, propertyId: property.id, roomId: room.id, number: letter, rent }).returning();
      bedIds.push(bed.id);
    }
  }
  return { property, bedIds };
}

const first = await makeProperty('Sunrise Boys PG', 'boys', '14, 5th Cross, Koramangala, Bengaluru', ['101', '102', '201', '202'], 850000);
const second = await makeProperty('Sunrise Ladies Hostel', 'girls', '7, 2nd Main, HSR Layout, Bengaluru', ['A1', 'A2'], 950000);

const [staff] = await db.insert(users).values({
  tenantId: tenant.id, role: 'staff', name: 'Meena Iyer', phone: '9000000002', passwordHash, staffRole: 'Manager',
  permissions: ['students', 'rooms', 'rent', 'payments', 'expenses', 'complaints', 'announcements', 'reports'], propertyIds: [first.property.id],
}).returning();

const people: [string, string, string, number][] = [
  ['Arjun Nair', '9000000101', 'active', -120],
  ['Rohit Sharma', '9000000102', 'active', -95],
  ['Vikram Singh', '9000000103', 'active', -80],
  ['Karthik Reddy', '9000000104', 'profile_completed', -30],
  ['Sameer Khan', '9000000105', 'profile_incomplete', -12],
  ['Dev Patel', '9000000106', 'invitation_sent', -2],
];
const seeded: (typeof students.$inferSelect)[] = [];
for (const [i, [name, phone, status, joinedAgo]] of people.entries()) {
  const [user] = await db.insert(users).values({ tenantId: tenant.id, role: 'student', name, phone, passwordHash }).returning();
  const complete = ['active', 'profile_completed'].includes(status);
  const [student] = await db.insert(students).values({
    tenantId: tenant.id, propertyId: first.property.id, userId: user.id, name, phone, status, joiningDate: addDays(today, joinedAgo), monthlyRent: 850000, depositAmount: 850000, bedId: first.bedIds[i],
    ...(complete ? {
      dob: '2002-06-15', gender: 'Male', permanentAddress: '22 Lake View Road', city: 'Kochi', state: 'Kerala', occupation: 'Software engineer', institution: 'Acme Technologies',
      guardianName: 'Suresh', guardianPhone: '9812345678', emergencyContact: '9812345678', emergencyRelation: 'Father', profileCompletedAt: new Date(),
    } : {}),
  }).returning();
  await db.update(beds).set({ status: 'occupied' }).where(eq(beds.id, first.bedIds[i]));
  seeded.push(student);
}
await db.update(beds).set({ status: 'maintenance' }).where(eq(beds.id, first.bedIds[11]));

const [ladiesUser] = await db.insert(users).values({ tenantId: tenant.id, role: 'student', name: 'Priya Menon', phone: '9000000201', passwordHash }).returning();
const [ladies] = await db.insert(students).values({
  tenantId: tenant.id, propertyId: second.property.id, userId: ladiesUser.id, name: 'Priya Menon', phone: '9000000201', status: 'active', joiningDate: addDays(today, -70), monthlyRent: 950000, depositAmount: 950000, bedId: second.bedIds[0],
}).returning();
await db.update(beds).set({ status: 'occupied' }).where(eq(beds.id, second.bedIds[0]));

const actor = { id: owner.id, name: owner.name, tenantId: tenant.id };
// Last month's invoices are due in the past, so unpaid ones show as overdue.
await db.transaction(async (tx) => {
  for (const student of seeded.slice(0, 3)) await createInvoice(tx, { property: first.property, student, period: lastPeriod, rent: student.monthlyRent, actorId: owner.id });
});
await generateInvoicesForProperty(db, first.property, period, owner.id);
await generateInvoicesForProperty(db, second.property, period, owner.id);

const invoiceFor = async (studentId: string, p: string, handle: Tx = db) => {
  const rows = await handle.select().from(invoices).where(eq(invoices.studentId, studentId));
  return rows.find((row) => row.period === p)!;
};
const base = (studentId: string, propertyId: string) => ({ tenantId: tenant.id, propertyId, studentId });

await db.transaction(async (tx) => {
  for (const student of [seeded[0], seeded[1]]) {
    const inv = await invoiceFor(student.id, lastPeriod, tx);
    await recordOwnerPayment(tx, { ...base(student.id, first.property.id), invoiceId: inv.id, kind: 'rent', amount: inv.total, method: 'upi', utr: `4301${student.phone}`, paymentDate: addDays(today, -25) }, actor);
  }
  for (const student of seeded.slice(0, 3)) {
    await recordOwnerPayment(tx, { ...base(student.id, first.property.id), kind: 'deposit', amount: student.depositAmount, method: 'bank_transfer', paymentDate: student.joiningDate }, actor);
  }
  await recordOwnerPayment(tx, { ...base(seeded[0].id, first.property.id), kind: 'advance', amount: 300000, method: 'cash', paymentDate: addDays(today, -10), notes: 'Advance for next month' }, actor);
  const current = await invoiceFor(seeded[0].id, period, tx);
  await recordOwnerPayment(tx, { ...base(seeded[0].id, first.property.id), invoiceId: current.id, kind: 'rent', amount: current.total, method: 'cash', paymentDate: today }, actor);
});

// A claim waiting for the owner. The proof is demo data, so no screenshot is attached.
const pendingInvoice = await invoiceFor(seeded[1].id, period);
await db.insert(payments).values({
  ...base(seeded[1].id, first.property.id), invoiceId: pendingInvoice.id, kind: 'rent', status: 'pending_verification', amount: pendingInvoice.total, method: 'upi', utr: '430198765432', paymentDate: today, submittedByUserId: seeded[1].userId,
});

await db.insert(expenses).values([
  { tenantId: tenant.id, propertyId: first.property.id, category: 'electricity', amount: 1845000, date: today, description: 'BESCOM bill', method: 'upi', addedByUserId: owner.id },
  { tenantId: tenant.id, propertyId: first.property.id, category: 'food', amount: 2250000, date: today, description: 'Monthly groceries', method: 'bank_transfer', addedByUserId: staff.id },
  { tenantId: tenant.id, propertyId: second.property.id, category: 'internet', amount: 150000, date: today, description: 'Broadband', method: 'upi', addedByUserId: owner.id },
]);
await db.insert(complaints).values([
  { ...base(seeded[1].id, first.property.id), category: 'Plumbing', description: 'The bathroom tap on the first floor is leaking.' },
  { ...base(seeded[2].id, first.property.id), category: 'Internet', description: 'Wi-Fi drops every evening.', status: 'in_progress', assignedToUserId: staff.id },
]);
await db.insert(announcements).values({ tenantId: tenant.id, propertyId: first.property.id, category: 'water', title: 'Water supply off on Sunday', body: 'The overhead tank is being cleaned on Sunday from 10 AM to 1 PM.', createdByUserId: owner.id });
await db.update(students).set({ expectedCheckoutDate: addDays(today, 18) }).where(eq(students.id, seeded[2].id));

// Other customers, so the super admin dashboard has every subscription state to show.
const others: [string, string, string, string, string, number, string][] = [
  ['Green Nest Hostels', 'Anita Desai', '9000000301', 'green@pgmanager.test', 'monthly', 149900, addDays(today, 5)],
  ['Campus Living', 'Farhan Ali', '9000000302', 'campus@pgmanager.test', 'trial', 0, addDays(today, 9)],
  ['Metro Stay', 'Lakshmi Rao', '9000000303', 'expired@pgmanager.test', 'quarterly', 399900, addDays(today, -6)],
];
for (const [businessName, ownerName, ownerPhone, ownerEmail, plan, planPrice, expiresAt] of others) {
  const [row] = await db.insert(tenants).values({ businessName, ownerName, ownerPhone, ownerEmail, plan, planPrice, expiresAt }).returning();
  await db.insert(users).values({ tenantId: row.id, role: 'owner', name: ownerName, phone: ownerPhone, email: ownerEmail, passwordHash });
}

console.log(`Seeded. Log in with admin@pgmanager.test, owner@pgmanager.test, 9000000002 (staff) or 9000000101 (student). Password: ${DEMO_PASSWORD}`);
process.exit(0);
