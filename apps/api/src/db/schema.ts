import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const tenantRef = () => uuid('tenant_id').notNull().references(() => tenants.id);
const propertyRef = () => uuid('property_id').notNull().references(() => properties.id);
const day = (name: string) => date(name, { mode: 'string' });
const when = (name: string) => timestamp(name, { withTimezone: true });

/** A paying customer: one PG owner with one or more properties. */
export const tenants = pgTable('tenants', {
  id: id(),
  businessName: text('business_name').notNull(),
  ownerName: text('owner_name').notNull(),
  ownerPhone: text('owner_phone').notNull(),
  ownerEmail: text('owner_email').notNull(),
  active: boolean('active').notNull().default(true),
  plan: text('plan').notNull().default('trial'),
  planPrice: integer('plan_price').notNull().default(0),
  expiresAt: day('expires_at').notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('tenants_owner_phone').on(t.ownerPhone), uniqueIndex('tenants_owner_email').on(t.ownerEmail)]);

export const subscriptionEvents = pgTable('subscription_events', {
  id: id(),
  tenantId: tenantRef(),
  action: text('action').notNull(),
  plan: text('plan'),
  planPrice: integer('plan_price'),
  expiresAt: day('expires_at'),
  note: text('note'),
  actorUserId: uuid('actor_user_id'),
  createdAt: createdAt(),
}, (t) => [index('subscription_events_tenant').on(t.tenantId)]);

export const users = pgTable('users', {
  id: id(),
  tenantId: uuid('tenant_id').references(() => tenants.id),
  role: text('role').notNull(),
  name: text('name').notNull(),
  phone: text('phone'),
  email: text('email'),
  passwordHash: text('password_hash'),
  active: boolean('active').notNull().default(true),
  staffRole: text('staff_role'),
  permissions: jsonb('permissions').$type<string[]>().notNull().default([]),
  /** Staff only. Empty means no property until the owner assigns one. */
  propertyIds: jsonb('property_ids').$type<string[]>().notNull().default([]),
  lastLoginAt: when('last_login_at'),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('users_tenant_phone').on(t.tenantId, t.phone),
  index('users_phone').on(t.phone),
  index('users_email').on(t.email),
]);

export const sessions = pgTable('sessions', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id),
  tokenHash: text('token_hash').notNull(),
  expiresAt: when('expires_at').notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('sessions_token').on(t.tokenHash), index('sessions_user').on(t.userId)]);

export const otpCodes = pgTable('otp_codes', {
  id: id(),
  phone: text('phone').notNull(),
  purpose: text('purpose').notNull(),
  codeHash: text('code_hash').notNull(),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: when('expires_at').notNull(),
  consumedAt: when('consumed_at'),
  createdAt: createdAt(),
}, (t) => [index('otp_phone').on(t.phone, t.purpose)]);

export const files = pgTable('files', {
  id: id(),
  tenantId: uuid('tenant_id').references(() => tenants.id),
  uploadedByUserId: uuid('uploaded_by_user_id').notNull(),
  /** 'private' files are visible to the uploader and tenant staff; 'tenant' files to anyone in the tenant. */
  visibility: text('visibility').notNull().default('private'),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
  storageKey: text('storage_key').notNull(),
  originalName: text('original_name'),
  createdAt: createdAt(),
}, (t) => [index('files_tenant').on(t.tenantId)]);

export const properties = pgTable('properties', {
  id: id(),
  tenantId: tenantRef(),
  name: text('name').notNull(),
  address: text('address').notNull(),
  city: text('city'),
  phone: text('phone').notNull(),
  email: text('email'),
  type: text('type').notNull(),
  floorsCount: integer('floors_count').notNull().default(1),
  facilities: jsonb('facilities').$type<string[]>().notNull().default([]),
  foodAvailable: boolean('food_available').notNull().default(false),
  foodDetails: text('food_details'),
  rules: text('rules'),
  checkinPolicy: text('checkin_policy'),
  checkoutPolicy: text('checkout_policy'),
  ownerDetails: text('owner_details'),
  photoFileIds: jsonb('photo_file_ids').$type<string[]>().notNull().default([]),
  upiId: text('upi_id'),
  upiQrFileId: uuid('upi_qr_file_id'),
  upiAccountHolder: text('upi_account_holder'),
  paymentInstructions: text('payment_instructions'),
  paymentSubmissionsEnabled: boolean('payment_submissions_enabled').notNull().default(true),
  rentDueDay: integer('rent_due_day').notNull().default(5),
  invoiceDay: integer('invoice_day').notNull().default(1),
  autoGenerateInvoices: boolean('auto_generate_invoices').notNull().default(true),
  prorationRule: text('proration_rule').notNull().default('actual_days'),
  lateFeeAmount: integer('late_fee_amount').notNull().default(0),
  lateFeeAfterDays: integer('late_fee_after_days').notNull().default(5),
  autoApplyLateFee: boolean('auto_apply_late_fee').notNull().default(false),
  requireIdProof: boolean('require_id_proof').notNull().default(false),
  expenseApprovalEnabled: boolean('expense_approval_enabled').notNull().default(false),
  invoiceSeq: integer('invoice_seq').notNull().default(0),
  receiptSeq: integer('receipt_seq').notNull().default(0),
  createdAt: createdAt(),
}, (t) => [index('properties_tenant').on(t.tenantId)]);

export const buildings = pgTable('buildings', {
  id: id(),
  tenantId: tenantRef(),
  propertyId: propertyRef(),
  name: text('name').notNull(),
  createdAt: createdAt(),
}, (t) => [index('buildings_property').on(t.propertyId)]);

export const floors = pgTable('floors', {
  id: id(),
  tenantId: tenantRef(),
  propertyId: propertyRef(),
  buildingId: uuid('building_id').notNull().references(() => buildings.id),
  name: text('name').notNull(),
  createdAt: createdAt(),
}, (t) => [index('floors_building').on(t.buildingId)]);

export const rooms = pgTable('rooms', {
  id: id(),
  tenantId: tenantRef(),
  propertyId: propertyRef(),
  floorId: uuid('floor_id').notNull().references(() => floors.id),
  number: text('number').notNull(),
  capacity: integer('capacity').notNull(),
  defaultRent: integer('default_rent').notNull().default(0),
  notes: text('notes'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('rooms_property_number').on(t.propertyId, t.number)]);

export const beds = pgTable('beds', {
  id: id(),
  tenantId: tenantRef(),
  propertyId: propertyRef(),
  roomId: uuid('room_id').notNull().references(() => rooms.id),
  number: text('number').notNull(),
  rent: integer('rent').notNull().default(0),
  status: text('status').notNull().default('vacant'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('beds_room_number').on(t.roomId, t.number), index('beds_property').on(t.propertyId)]);

export const students = pgTable('students', {
  id: id(),
  tenantId: tenantRef(),
  propertyId: propertyRef(),
  userId: uuid('user_id').notNull().references(() => users.id),
  name: text('name').notNull(),
  phone: text('phone').notNull(),
  status: text('status').notNull().default('invitation_pending'),
  joiningDate: day('joining_date').notNull(),
  expectedCheckoutDate: day('expected_checkout_date'),
  leavingDate: day('leaving_date'),
  monthlyRent: integer('monthly_rent').notNull(),
  rentDueDay: integer('rent_due_day'),
  depositAmount: integer('deposit_amount').notNull().default(0),
  bedId: uuid('bed_id').references(() => beds.id),
  dob: day('dob'),
  gender: text('gender'),
  email: text('email'),
  permanentAddress: text('permanent_address'),
  city: text('city'),
  state: text('state'),
  occupation: text('occupation'),
  institution: text('institution'),
  guardianName: text('guardian_name'),
  motherName: text('mother_name'),
  guardianPhone: text('guardian_phone'),
  emergencyContact: text('emergency_contact'),
  emergencyRelation: text('emergency_relation'),
  /** Identity numbers are AES-256-GCM encrypted; only the last four digits are stored in clear. */
  aadhaarEnc: text('aadhaar_enc'),
  aadhaarLast4: text('aadhaar_last4'),
  altIdType: text('alt_id_type'),
  altIdEnc: text('alt_id_enc'),
  altIdLast4: text('alt_id_last4'),
  profileCompletedAt: when('profile_completed_at'),
  archivedAt: when('archived_at'),
  createdAt: createdAt(),
}, (t) => [
  index('students_tenant_property').on(t.tenantId, t.propertyId),
  index('students_user').on(t.userId),
  uniqueIndex('students_bed_current').on(t.bedId).where(sql`${t.bedId} is not null`),
  uniqueIndex('students_tenant_phone_current').on(t.tenantId, t.phone).where(sql`${t.status} <> 'checked_out'`),
]);

export const invitations = pgTable('invitations', {
  id: id(),
  tenantId: tenantRef(),
  studentId: uuid('student_id').notNull().references(() => students.id),
  tokenHash: text('token_hash').notNull(),
  /** Kept encrypted so the owner can copy and re-share the same link while it is valid. */
  tokenEnc: text('token_enc').notNull(),
  expiresAt: when('expires_at').notNull(),
  acceptedAt: when('accepted_at'),
  revokedAt: when('revoked_at'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('invitations_token').on(t.tokenHash), index('invitations_student').on(t.studentId)]);

/** Check-in, transfer and check-out history. */
export const allocations = pgTable('allocations', {
  id: id(),
  tenantId: tenantRef(),
  propertyId: propertyRef(),
  studentId: uuid('student_id').notNull().references(() => students.id),
  bedId: uuid('bed_id').notNull().references(() => beds.id),
  roomNumber: text('room_number').notNull(),
  bedNumber: text('bed_number').notNull(),
  fromDate: day('from_date').notNull(),
  toDate: day('to_date'),
  reason: text('reason').notNull(),
  note: text('note'),
  createdAt: createdAt(),
}, (t) => [index('allocations_student').on(t.studentId)]);

export const invoices = pgTable('invoices', {
  id: id(),
  tenantId: tenantRef(),
  propertyId: propertyRef(),
  studentId: uuid('student_id').notNull().references(() => students.id),
  number: text('number').notNull(),
  period: text('period').notNull(),
  dueDate: day('due_date').notNull(),
  status: text('status').notNull().default('unpaid'),
  /** Sum of the line items. */
  total: integer('total').notNull().default(0),
  /** Sum of collected payments allocated to this invoice. Only an owner's approval changes it. */
  paid: integer('paid').notNull().default(0),
  /**
   * Unpaid balance from earlier invoices when this one was issued. Shown on statements for information
   * and never added to `total`, because the earlier invoices remain open and would be counted twice.
   */
  broughtForward: integer('brought_forward').notNull().default(0),
  cancelReason: text('cancel_reason'),
  cancelledAt: when('cancelled_at'),
  createdByUserId: uuid('created_by_user_id'),
  createdAt: createdAt(),
}, (t) => [
  // Rejecting duplicates here means a retried or concurrent generation can never bill a month twice.
  uniqueIndex('invoices_one_per_month').on(t.studentId, t.period).where(sql`${t.status} <> 'cancelled'`),
  uniqueIndex('invoices_number').on(t.propertyId, t.number),
  index('invoices_tenant_status').on(t.tenantId, t.status),
]);

export const invoiceItems = pgTable('invoice_items', {
  id: id(),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id),
  type: text('type').notNull(),
  description: text('description'),
  /** Negative for discounts and checkout adjustments. */
  amount: integer('amount').notNull(),
  createdByUserId: uuid('created_by_user_id'),
  createdAt: createdAt(),
}, (t) => [index('invoice_items_invoice').on(t.invoiceId)]);

export const payments = pgTable('payments', {
  id: id(),
  tenantId: tenantRef(),
  propertyId: propertyRef(),
  studentId: uuid('student_id').notNull().references(() => students.id),
  invoiceId: uuid('invoice_id').references(() => invoices.id),
  kind: text('kind').notNull(),
  status: text('status').notNull(),
  /** Amount the student claimed, or the owner typed in. */
  amount: integer('amount').notNull(),
  /** Amount the owner confirmed against the bank statement. Null until approved. */
  approvedAmount: integer('approved_amount'),
  method: text('method').notNull(),
  utr: text('utr'),
  paymentDate: day('payment_date').notNull(),
  screenshotFileId: uuid('screenshot_file_id'),
  notes: text('notes'),
  submittedByUserId: uuid('submitted_by_user_id').notNull(),
  reviewedByUserId: uuid('reviewed_by_user_id'),
  reviewedAt: when('reviewed_at'),
  rejectionReason: text('rejection_reason'),
  createdAt: createdAt(),
}, (t) => [
  index('payments_tenant_status').on(t.tenantId, t.status),
  index('payments_student').on(t.studentId),
  index('payments_invoice').on(t.invoiceId),
  // A UTR identifies one bank transaction, so it can back only one live payment. Rejected ones can be resubmitted.
  uniqueIndex('payments_utr_live').on(t.tenantId, t.utr)
    .where(sql`${t.utr} is not null and ${t.status} in ('pending_verification','approved','partially_paid')`),
]);

export const paymentEvents = pgTable('payment_events', {
  id: id(),
  paymentId: uuid('payment_id').notNull().references(() => payments.id),
  action: text('action').notNull(),
  amount: integer('amount'),
  reason: text('reason'),
  actorUserId: uuid('actor_user_id').notNull(),
  createdAt: createdAt(),
}, (t) => [index('payment_events_payment').on(t.paymentId)]);

export const receipts = pgTable('receipts', {
  id: id(),
  tenantId: tenantRef(),
  propertyId: propertyRef(),
  studentId: uuid('student_id').notNull().references(() => students.id),
  paymentId: uuid('payment_id').notNull().references(() => payments.id),
  number: text('number').notNull(),
  /** Frozen at issue so later edits to the room, name or balance never rewrite an old receipt. */
  snapshot: jsonb('snapshot').$type<ReceiptSnapshot>().notNull(),
  voidedAt: when('voided_at'),
  voidReason: text('void_reason'),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('receipts_payment').on(t.paymentId),
  uniqueIndex('receipts_number').on(t.propertyId, t.number),
  index('receipts_student').on(t.studentId),
]);

export interface ReceiptSnapshot {
  pgName: string;
  propertyAddress: string;
  propertyPhone: string;
  propertyEmail: string | null;
  ownerName: string;
  studentName: string;
  roomNumber: string;
  bedNumber: string;
  paymentDate: string;
  amount: number;
  method: string;
  utr: string | null;
  kind: string;
  invoiceNumber: string | null;
  invoicePeriod: string | null;
  outstandingBalance: number;
}

export const depositTransactions = pgTable('deposit_transactions', {
  id: id(),
  tenantId: tenantRef(),
  propertyId: propertyRef(),
  studentId: uuid('student_id').notNull().references(() => students.id),
  type: text('type').notNull(),
  amount: integer('amount').notNull(),
  date: day('date').notNull(),
  description: text('description'),
  method: text('method'),
  createdByUserId: uuid('created_by_user_id').notNull(),
  createdAt: createdAt(),
}, (t) => [index('deposit_tx_student').on(t.studentId)]);

export const settlements = pgTable('settlements', {
  id: id(),
  tenantId: tenantRef(),
  propertyId: propertyRef(),
  studentId: uuid('student_id').notNull().references(() => students.id),
  leavingDate: day('leaving_date').notNull(),
  statement: jsonb('statement').$type<SettlementStatement>().notNull(),
  notes: text('notes'),
  createdByUserId: uuid('created_by_user_id').notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('settlements_student').on(t.studentId, t.leavingDate)]);

export interface SettlementStatement {
  leavingDate: string;
  finalPeriod: string;
  monthlyRent: number;
  finalRent: number;
  occupiedDays: number;
  prorationRule: string;
  charges: { description: string; amount: number }[];
  damages: { description: string; amount: number }[];
  invoices: { number: string; period: string; total: number; paid: number; balance: number }[];
  outstanding: number;
  depositHeld: number;
  advanceBalance: number;
  advanceUsed: number;
  depositUsedForDues: number;
  refundable: number;
  amountDue: number;
}

export const expenses = pgTable('expenses', {
  id: id(),
  tenantId: tenantRef(),
  propertyId: propertyRef(),
  category: text('category').notNull(),
  amount: integer('amount').notNull(),
  date: day('date').notNull(),
  description: text('description'),
  method: text('method').notNull(),
  attachmentFileId: uuid('attachment_file_id'),
  approvalStatus: text('approval_status').notNull().default('not_required'),
  addedByUserId: uuid('added_by_user_id').notNull(),
  reviewedByUserId: uuid('reviewed_by_user_id'),
  createdAt: createdAt(),
}, (t) => [index('expenses_property_date').on(t.propertyId, t.date)]);

export const complaints = pgTable('complaints', {
  id: id(),
  tenantId: tenantRef(),
  propertyId: propertyRef(),
  studentId: uuid('student_id').notNull().references(() => students.id),
  category: text('category').notNull(),
  description: text('description').notNull(),
  photoFileId: uuid('photo_file_id'),
  status: text('status').notNull().default('open'),
  assignedToUserId: uuid('assigned_to_user_id').references(() => users.id),
  resolution: text('resolution'),
  resolvedAt: when('resolved_at'),
  closedAt: when('closed_at'),
  createdAt: createdAt(),
}, (t) => [index('complaints_tenant_status').on(t.tenantId, t.status), index('complaints_student').on(t.studentId)]);

export const complaintComments = pgTable('complaint_comments', {
  id: id(),
  complaintId: uuid('complaint_id').notNull().references(() => complaints.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  body: text('body').notNull(),
  statusChange: text('status_change'),
  createdAt: createdAt(),
}, (t) => [index('complaint_comments_complaint').on(t.complaintId)]);

export const announcements = pgTable('announcements', {
  id: id(),
  tenantId: tenantRef(),
  propertyId: propertyRef(),
  category: text('category').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  createdByUserId: uuid('created_by_user_id').notNull(),
  createdAt: createdAt(),
}, (t) => [index('announcements_property').on(t.propertyId)]);

export const notifications = pgTable('notifications', {
  id: id(),
  tenantId: uuid('tenant_id').references(() => tenants.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  type: text('type').notNull(),
  title: text('title').notNull(),
  body: text('body'),
  link: text('link'),
  /** Set by scheduled jobs so a rerun never repeats a reminder. */
  dedupeKey: text('dedupe_key'),
  readAt: when('read_at'),
  createdAt: createdAt(),
}, (t) => [
  index('notifications_user').on(t.userId, t.createdAt),
  uniqueIndex('notifications_dedupe').on(t.userId, t.dedupeKey).where(sql`${t.dedupeKey} is not null`),
]);

export const activityLog = pgTable('activity_log', {
  id: id(),
  tenantId: uuid('tenant_id').references(() => tenants.id),
  propertyId: uuid('property_id'),
  actorUserId: uuid('actor_user_id'),
  actorName: text('actor_name'),
  action: text('action').notNull(),
  entityType: text('entity_type'),
  entityId: uuid('entity_id'),
  summary: text('summary'),
  createdAt: createdAt(),
}, (t) => [
  index('activity_tenant').on(t.tenantId, t.createdAt),
  index('activity_entity').on(t.entityId),
  index('activity_actor').on(t.actorUserId),
]);
