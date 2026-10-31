import { z } from 'zod';
import {
  ANNOUNCEMENT_CATEGORIES,
  BED_STATUSES,
  COMPLAINT_CATEGORIES,
  COMPLAINT_STATUSES,
  DEPOSIT_TX_TYPES,
  EXPENSE_CATEGORIES,
  INVOICE_ITEM_TYPES,
  PAYMENT_KINDS,
  PAYMENT_METHODS,
  PERMISSIONS,
  PLANS,
  PROPERTY_TYPES,
  PRORATION_RULES,
} from './constants';
import { isValidDate } from './dates';

const str = (max = 200) => z.string().trim().max(max);
const required = (label: string, max = 200) => z.string().trim().min(1, `${label} is required`).max(max);
const optionalStr = (max = 200) => str(max).optional().nullable();

export const phoneSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, '').replace(/^(\+91|91(?=\d{10}$)|0(?=\d{10}$))/, ''))
  .pipe(z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number'));

export const dateSchema = z.string({ error: 'Enter a valid date' }).refine(isValidDate, 'Enter a valid date');
export const periodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Enter a valid month');
/** Integer paise. */
export const moneySchema = z.number({ error: 'Enter a valid amount' }).int('Enter a valid amount').min(0, 'Amount cannot be negative').max(100_000_000_00);
export const positiveMoney = moneySchema.min(1, 'Amount must be more than zero');
export const passwordSchema = z.string().min(8, 'Password must be at least 8 characters').max(128);
const emailOptional = z.union([z.literal(''), z.string().trim().toLowerCase().email('Enter a valid email')]).optional().nullable();
const uuid = z.uuid({ error: 'Please make a selection' });

export const loginSchema = z.object({ identifier: required('Phone or email'), password: z.string().min(1, 'Password is required') });
export const otpRequestSchema = z.object({ phone: phoneSchema });
export const otpVerifySchema = z.object({ phone: phoneSchema, code: z.string().trim().length(6, 'Enter the 6-digit code') });
export const resetPasswordSchema = otpVerifySchema.extend({ newPassword: passwordSchema });
export const changePasswordSchema = z.object({ currentPassword: z.string().optional(), newPassword: passwordSchema });

export const registerOwnerSchema = z.object({
  businessName: required('Business name'),
  ownerName: required('Owner name'),
  phone: phoneSchema,
  email: z.string().trim().toLowerCase().email('Enter a valid email'),
  password: passwordSchema,
});

export const createTenantSchema = registerOwnerSchema.extend({
  plan: z.enum(PLANS),
  planPrice: moneySchema.default(0),
  expiresAt: dateSchema,
});

export const updateSubscriptionSchema = z.object({
  plan: z.enum(PLANS),
  planPrice: moneySchema,
  expiresAt: dateSchema,
  note: optionalStr(500),
});

export const reasonSchema = z.object({ reason: required('Reason', 500) });
export const optionalReasonSchema = z.object({ reason: optionalStr(500) });
export const reminderSchema = z.object({ message: optionalStr(500) });

export const propertySchema = z.object({
  name: required('PG name'),
  address: required('Property address', 500),
  city: optionalStr(),
  phone: phoneSchema,
  email: emailOptional,
  type: z.enum(PROPERTY_TYPES),
  floorsCount: z.number().int().min(0).max(200).default(1),
  facilities: z.array(str(80)).max(50).default([]),
  foodAvailable: z.boolean().default(false),
  foodDetails: optionalStr(1000),
  rules: optionalStr(5000),
  checkinPolicy: optionalStr(2000),
  checkoutPolicy: optionalStr(2000),
  ownerDetails: optionalStr(1000),
  photoFileIds: z.array(uuid).max(12).default([]),
});

export const propertySettingsSchema = z.object({
  upiId: z.union([z.literal(''), z.string().trim().regex(/^[\w.\-]+@[\w.\-]+$/, 'Enter a valid UPI ID')]).optional().nullable(),
  upiQrFileId: uuid.optional().nullable(),
  upiAccountHolder: optionalStr(),
  paymentInstructions: optionalStr(1000),
  paymentSubmissionsEnabled: z.boolean().optional(),
  rentDueDay: z.number().int().min(1).max(31).optional(),
  invoiceDay: z.number().int().min(1).max(28).optional(),
  autoGenerateInvoices: z.boolean().optional(),
  prorationRule: z.enum(PRORATION_RULES).optional(),
  lateFeeAmount: moneySchema.optional(),
  lateFeeAfterDays: z.number().int().min(0).max(60).optional(),
  autoApplyLateFee: z.boolean().optional(),
  requireIdProof: z.boolean().optional(),
  expenseApprovalEnabled: z.boolean().optional(),
});

export const buildingSchema = z.object({ propertyId: uuid, name: required('Building name', 80) });
export const floorSchema = z.object({ buildingId: uuid, name: required('Floor name', 80) });
export const roomSchema = z.object({
  floorId: uuid,
  number: required('Room number', 20),
  capacity: z.number().int().min(1, 'Capacity must be at least 1').max(30),
  defaultRent: moneySchema.default(0),
  notes: optionalStr(300),
});
export const roomUpdateSchema = z.object({ number: str(20).min(1).optional(), notes: optionalStr(300), defaultRent: moneySchema.optional() });
export const bedCreateSchema = z.object({ number: required('Bed number', 20), rent: moneySchema.default(0) });
export const bedUpdateSchema = z.object({
  number: str(20).min(1).optional(),
  rent: moneySchema.optional(),
  status: z.enum(BED_STATUSES).optional(),
});

export const studentQuickSchema = z.object({
  propertyId: uuid,
  name: required('Student name'),
  phone: phoneSchema,
  joiningDate: dateSchema,
  bedId: z.uuid({ error: 'Select a room and bed' }),
  monthlyRent: moneySchema,
  depositAmount: moneySchema.default(0),
  sendInvite: z.boolean().default(true),
});

export const studentProfileSchema = z.object({
  name: required('Full name'),
  dob: dateSchema,
  gender: required('Gender', 20),
  email: emailOptional,
  permanentAddress: required('Permanent address', 500),
  city: required('City', 80),
  state: required('State', 80),
  occupation: required('Occupation', 80),
  institution: required('College or company name'),
  guardianName: required('Father or guardian name'),
  motherName: optionalStr(),
  guardianPhone: phoneSchema,
  emergencyContact: phoneSchema,
  emergencyRelation: required('Relationship with emergency contact', 60),
  aadhaar: z.union([z.literal(''), z.string().trim().regex(/^[2-9]\d{11}$/, 'Aadhaar must be 12 digits')]).optional().nullable(),
  altIdType: optionalStr(40),
  altIdNumber: optionalStr(40),
});
/** Staff can correct individual fields, so nothing is mandatory on this path. */
export const studentEditSchema = studentProfileSchema.partial().extend({
  monthlyRent: moneySchema.optional(),
  rentDueDay: z.number().int().min(1).max(31).nullable().optional(),
  depositAmount: moneySchema.optional(),
  joiningDate: dateSchema.optional(),
  phone: phoneSchema.optional(),
});
export const allocateSchema = z.object({ bedId: uuid, monthlyRent: moneySchema.optional(), note: optionalStr(300) });
export const noticeSchema = z.object({ expectedCheckoutDate: dateSchema.nullable() });

export const checkoutSchema = z.object({
  leavingDate: dateSchema,
  charges: z.array(z.object({ description: required('Charge description'), amount: positiveMoney })).max(20).default([]),
  damages: z.array(z.object({ description: required('Damage description'), amount: positiveMoney })).max(20).default([]),
  notes: optionalStr(1000),
});

export const generateInvoicesSchema = z.object({ propertyId: uuid, period: periodSchema });
export const invoiceItemSchema = z.object({
  type: z.enum(INVOICE_ITEM_TYPES),
  description: optionalStr(),
  amount: positiveMoney,
});

export const ownerPaymentSchema = z
  .object({
    studentId: uuid,
    kind: z.enum(PAYMENT_KINDS),
    invoiceId: uuid.optional().nullable(),
    amount: positiveMoney,
    method: z.enum(PAYMENT_METHODS),
    utr: optionalStr(40),
    paymentDate: dateSchema,
    notes: optionalStr(500),
  })
  .refine((v) => v.kind !== 'rent' || !!v.invoiceId, { message: 'Select the invoice this payment is for', path: ['invoiceId'] });

export const studentPaymentSchema = z
  .object({
    kind: z.enum(PAYMENT_KINDS).default('rent'),
    invoiceId: uuid.optional().nullable(),
    amount: positiveMoney,
    utr: z.string().trim().regex(/^[A-Za-z0-9]{6,30}$/, 'Enter the UTR/reference number from your UPI app'),
    paymentDate: dateSchema,
    screenshotFileId: z.uuid({ error: 'Upload the payment screenshot' }),
  })
  .refine((v) => v.kind !== 'rent' || !!v.invoiceId, { message: 'Select the invoice this payment is for', path: ['invoiceId'] });

export const approvePaymentSchema = z.object({ approvedAmount: positiveMoney.optional(), note: optionalStr(500) });
export const applyAdvanceSchema = z.object({ amount: positiveMoney });

export const depositTxSchema = z.object({
  type: z.enum(DEPOSIT_TX_TYPES),
  amount: positiveMoney,
  date: dateSchema,
  description: optionalStr(500),
  method: optionalStr(40),
});

export const expenseSchema = z.object({
  propertyId: uuid,
  category: z.enum(EXPENSE_CATEGORIES),
  amount: positiveMoney,
  date: dateSchema,
  description: optionalStr(500),
  method: z.enum(PAYMENT_METHODS),
  attachmentFileId: uuid.optional().nullable(),
});

export const complaintSchema = z.object({
  category: z.enum(COMPLAINT_CATEGORIES),
  description: required('Description', 2000),
  photoFileId: uuid.optional().nullable(),
});
export const complaintUpdateSchema = z.object({
  status: z.enum(COMPLAINT_STATUSES).optional(),
  assignedToUserId: uuid.nullable().optional(),
  resolution: optionalStr(2000),
});
export const commentSchema = z.object({ body: required('Comment', 2000) });

export const announcementSchema = z.object({
  propertyId: uuid,
  category: z.enum(ANNOUNCEMENT_CATEGORIES),
  title: required('Title'),
  body: required('Message', 3000),
});

export const staffSchema = z.object({
  name: required('Name'),
  phone: phoneSchema,
  email: emailOptional,
  password: passwordSchema,
  staffRole: required('Role', 60),
  permissions: z.array(z.enum(PERMISSIONS)).default([]),
  propertyIds: z.array(uuid).default([]),
});
export const staffUpdateSchema = z.object({
  name: str().min(1).optional(),
  staffRole: str(60).min(1).optional(),
  permissions: z.array(z.enum(PERMISSIONS)).optional(),
  propertyIds: z.array(uuid).optional(),
  active: z.boolean().optional(),
  password: passwordSchema.optional(),
});
