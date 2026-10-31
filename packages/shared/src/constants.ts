export const ROLES = ['super_admin', 'owner', 'staff', 'student'] as const;
export type Role = (typeof ROLES)[number];

export const PROPERTY_TYPES = ['boys', 'girls', 'coliving'] as const;
export const PROPERTY_TYPE_LABELS: Record<string, string> = { boys: 'Boys', girls: 'Girls', coliving: 'Co-living' };

export const PLANS = ['trial', 'monthly', 'quarterly', 'half_yearly', 'annual'] as const;
export type Plan = (typeof PLANS)[number];
export const PLAN_LABELS: Record<Plan, string> = {
  trial: 'Free trial',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  half_yearly: 'Half-yearly',
  annual: 'Annual',
};
export const PLAN_MONTHS: Record<Plan, number> = { trial: 0, monthly: 1, quarterly: 3, half_yearly: 6, annual: 12 };

export type SubscriptionState = 'trial' | 'active' | 'expired' | 'inactive';
export const SUBSCRIPTION_LABELS: Record<SubscriptionState, string> = {
  trial: 'Free trial',
  active: 'Active',
  expired: 'Expired',
  inactive: 'Deactivated',
};

export const STUDENT_STATUSES = [
  'invitation_pending',
  'invitation_sent',
  'profile_incomplete',
  'profile_completed',
  'active',
  'checked_out',
] as const;
export type StudentStatus = (typeof STUDENT_STATUSES)[number];
export const STUDENT_STATUS_LABELS: Record<StudentStatus, string> = {
  invitation_pending: 'Invitation pending',
  invitation_sent: 'Invitation sent',
  profile_incomplete: 'Profile incomplete',
  profile_completed: 'Profile completed',
  active: 'Active student',
  checked_out: 'Checked out',
};

export const BED_STATUSES = ['vacant', 'occupied', 'maintenance'] as const;
export type BedStatus = (typeof BED_STATUSES)[number];
export const BED_STATUS_LABELS: Record<BedStatus, string> = {
  vacant: 'Vacant',
  occupied: 'Occupied',
  maintenance: 'Maintenance',
};

export const INVOICE_STATUSES = ['unpaid', 'partial', 'paid', 'overdue', 'cancelled'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  unpaid: 'Unpaid',
  partial: 'Partially paid',
  paid: 'Paid',
  overdue: 'Overdue',
  cancelled: 'Cancelled',
};

export const INVOICE_ITEM_TYPES = [
  'rent',
  'electricity',
  'food',
  'maintenance',
  'late_fee',
  'discount',
  'other',
] as const;
export type InvoiceItemType = (typeof INVOICE_ITEM_TYPES)[number];
export const INVOICE_ITEM_LABELS: Record<InvoiceItemType, string> = {
  rent: 'Rent',
  electricity: 'Electricity',
  food: 'Food',
  maintenance: 'Maintenance',
  late_fee: 'Late fee',
  discount: 'Discount',
  other: 'Other charge',
};

export const PAYMENT_STATUSES = [
  'pending_verification',
  'approved',
  'rejected',
  'partially_paid',
  'reversed',
  'refunded',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  pending_verification: 'Pending verification',
  approved: 'Approved',
  rejected: 'Rejected',
  partially_paid: 'Partially paid',
  reversed: 'Reversed',
  refunded: 'Refunded',
};
/** Only these statuses count as money the owner has actually confirmed receiving. */
export const COLLECTED_PAYMENT_STATUSES: PaymentStatus[] = ['approved', 'partially_paid'];

export const PAYMENT_KINDS = ['rent', 'advance', 'deposit'] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];
export const PAYMENT_KIND_LABELS: Record<PaymentKind, string> = {
  rent: 'Rent',
  advance: 'Advance payment',
  deposit: 'Security deposit',
};

export const PAYMENT_METHODS = ['upi', 'cash', 'bank_transfer', 'cheque', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  upi: 'UPI',
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  cheque: 'Cheque',
  other: 'Other',
  deposit_adjustment: 'Adjusted from deposit',
  advance_adjustment: 'Adjusted from advance',
};

export const DEPOSIT_TX_TYPES = ['deduction', 'damage', 'outstanding_adjustment', 'refund'] as const;
export type DepositTxType = (typeof DEPOSIT_TX_TYPES)[number];
export const DEPOSIT_TX_LABELS: Record<DepositTxType, string> = {
  deduction: 'Deduction',
  damage: 'Damage',
  outstanding_adjustment: 'Outstanding charges adjusted',
  refund: 'Refund',
};

export const EXPENSE_CATEGORIES = [
  'electricity',
  'water',
  'internet',
  'food',
  'staff_salaries',
  'cleaning',
  'maintenance',
  'repairs',
  'furniture',
  'other',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  electricity: 'Electricity',
  water: 'Water',
  internet: 'Internet',
  food: 'Food',
  staff_salaries: 'Staff salaries',
  cleaning: 'Cleaning',
  maintenance: 'Maintenance',
  repairs: 'Repairs',
  furniture: 'Furniture',
  other: 'Other expenses',
};
export const EXPENSE_APPROVAL_LABELS: Record<string, string> = {
  not_required: 'Not required',
  pending: 'Pending approval',
  approved: 'Approved',
  rejected: 'Rejected',
};

export const COMPLAINT_STATUSES = ['open', 'assigned', 'in_progress', 'resolved', 'closed'] as const;
export type ComplaintStatus = (typeof COMPLAINT_STATUSES)[number];
export const COMPLAINT_STATUS_LABELS: Record<ComplaintStatus, string> = {
  open: 'Open',
  assigned: 'Assigned',
  in_progress: 'In progress',
  resolved: 'Resolved',
  closed: 'Closed',
};
export const COMPLAINT_CATEGORIES = [
  'Plumbing',
  'Electrical',
  'Furniture',
  'Cleaning',
  'Food',
  'Internet',
  'Security',
  'Other',
] as const;

export const ANNOUNCEMENT_CATEGORIES = ['food_timings', 'water', 'electricity', 'rules', 'holiday', 'general'] as const;
export type AnnouncementCategory = (typeof ANNOUNCEMENT_CATEGORIES)[number];
export const ANNOUNCEMENT_LABELS: Record<AnnouncementCategory, string> = {
  food_timings: 'Food timings',
  water: 'Water maintenance',
  electricity: 'Electricity maintenance',
  rules: 'PG rules',
  holiday: 'Holidays',
  general: 'General',
};

export const PERMISSIONS = [
  'students',
  'rooms',
  'rent',
  'payments',
  'expenses',
  'complaints',
  'announcements',
  'reports',
  'property',
] as const;
export type Permission = (typeof PERMISSIONS)[number];
export const PERMISSION_LABELS: Record<Permission, string> = {
  students: 'Students & check-in/out',
  rooms: 'Rooms & beds',
  rent: 'Rent & invoices',
  payments: 'Verify & record payments',
  expenses: 'Expenses',
  complaints: 'Complaints',
  announcements: 'Announcements',
  reports: 'Reports',
  property: 'Property settings',
};
export const STAFF_ROLE_PRESETS: Record<string, Permission[]> = {
  Manager: ['students', 'rooms', 'rent', 'payments', 'expenses', 'complaints', 'announcements', 'reports'],
  Accountant: ['rent', 'payments', 'expenses', 'reports'],
  Warden: ['students', 'rooms', 'complaints', 'announcements'],
  Maintenance: ['complaints'],
};

export const PRORATION_RULES = ['actual_days', 'thirty_days', 'half_month', 'full_month'] as const;
export type ProrationRule = (typeof PRORATION_RULES)[number];
export const PRORATION_LABELS: Record<ProrationRule, string> = {
  actual_days: 'Per day, using actual days in the month',
  thirty_days: 'Per day, using a 30-day month',
  half_month: 'Half rent up to 15 days, otherwise full',
  full_month: 'Always charge the full month',
};

export const ID_TYPES = ['PAN', 'Passport', 'Driving licence', 'Voter ID', 'College ID', 'Company ID'] as const;
export const GENDERS = ['Male', 'Female', 'Other'] as const;

/** Stable error codes the clients branch on. */
export const ERROR_CODES = {
  SUBSCRIPTION_EXPIRED: 'SUBSCRIPTION_EXPIRED',
  ACCOUNT_INACTIVE: 'ACCOUNT_INACTIVE',
  USER_INACTIVE: 'USER_INACTIVE',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
} as const;
