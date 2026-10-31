import type { InvoiceStatus, ProrationRule } from './constants';
import { daysInMonth, diffDays, monthEnd, periodOf } from './dates';

/** Rounds to the nearest whole rupee: rent statements are not issued in paise. */
const roundRupee = (paise: number) => Math.round(paise / 100) * 100;

/** Days occupied in `period`, counting both the joining and leaving days. */
export function occupiedDays(period: string, joiningDate: string, leavingDate?: string | null): number {
  const start = joiningDate > `${period}-01` ? joiningDate : `${period}-01`;
  const end = leavingDate && leavingDate < monthEnd(period) ? leavingDate : monthEnd(period);
  if (start > end) return 0;
  return diffDays(start, end) + 1;
}

export function proratedRent(
  monthlyRent: number,
  period: string,
  joiningDate: string,
  leavingDate: string | null | undefined,
  rule: ProrationRule,
): number {
  const days = occupiedDays(period, joiningDate, leavingDate);
  const total = daysInMonth(period);
  if (days <= 0) return 0;
  if (days >= total) return monthlyRent;
  switch (rule) {
    case 'full_month':
      return monthlyRent;
    case 'half_month':
      return days <= 15 ? roundRupee(monthlyRent / 2) : monthlyRent;
    case 'thirty_days':
      return Math.min(monthlyRent, roundRupee((monthlyRent * days) / 30));
    case 'actual_days':
    default:
      return roundRupee((monthlyRent * days) / total);
  }
}

export function invoiceStatus(args: {
  total: number;
  paid: number;
  dueDate: string;
  today: string;
  cancelled?: boolean;
}): InvoiceStatus {
  if (args.cancelled) return 'cancelled';
  if (args.paid >= args.total) return 'paid';
  if (args.today > args.dueDate) return 'overdue';
  return args.paid > 0 ? 'partial' : 'unpaid';
}

export interface SettlementInput {
  /** Unpaid balance across all open invoices, including final rent and charges. Negative means overpaid. */
  outstanding: number;
  depositHeld: number;
  advanceBalance: number;
  damages: number;
}

export interface SettlementResult {
  /** Portion of outstanding charges paid from the advance balance. */
  advanceUsed: number;
  /** Portion of outstanding charges paid from the deposit. */
  depositUsedForDues: number;
  depositAfterDamages: number;
  /** Money the PG must pay back to the student. */
  refundable: number;
  /** Money the student still owes after every adjustment. */
  amountDue: number;
}

/**
 * Settles dues from the advance first, then the deposit. Damages come off the deposit before dues, and
 * damages larger than the deposit become money owed by the student.
 */
export function calculateSettlement(input: SettlementInput): SettlementResult {
  const dues = Math.max(0, input.outstanding);
  const credit = Math.max(0, -input.outstanding);
  const damageFromDeposit = Math.min(input.damages, input.depositHeld);
  const damageShortfall = input.damages - damageFromDeposit;
  const depositAfterDamages = input.depositHeld - damageFromDeposit;

  const advanceUsed = Math.min(dues, input.advanceBalance);
  const depositUsedForDues = Math.min(dues - advanceUsed, depositAfterDamages);
  const unpaidDues = dues - advanceUsed - depositUsedForDues;

  const owed = unpaidDues + damageShortfall;
  const held = depositAfterDamages - depositUsedForDues + (input.advanceBalance - advanceUsed) + credit;
  const net = held - owed;
  return {
    advanceUsed,
    depositUsedForDues,
    depositAfterDamages,
    refundable: Math.max(0, net),
    amountDue: Math.max(0, -net),
  };
}

export { periodOf };
