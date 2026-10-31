import { describe, expect, it } from 'vitest';
import { addMonths, dueDateFor, formatDate } from './dates';
import { formatINR, toPaise } from './money';
import { calculateSettlement, invoiceStatus, occupiedDays, proratedRent } from './rent';
import { phoneSchema } from './schemas';

const RENT = 900_000; // ₹9,000

describe('proration', () => {
  it('counts joining and leaving days inclusively', () => {
    expect(occupiedDays('2026-11', '2026-11-16')).toBe(15);
    expect(occupiedDays('2026-11', '2026-10-01', '2026-11-10')).toBe(10);
    expect(occupiedDays('2026-11', '2026-11-05', '2026-11-05')).toBe(1);
    expect(occupiedDays('2026-11', '2026-12-01')).toBe(0);
  });
  it('charges full rent for a full month under every rule', () => {
    for (const rule of ['actual_days', 'thirty_days', 'half_month', 'full_month'] as const) {
      expect(proratedRent(RENT, '2026-11', '2026-01-01', null, rule)).toBe(RENT);
    }
  });
  it('applies each mid-month rule', () => {
    expect(proratedRent(RENT, '2026-11', '2026-11-16', null, 'actual_days')).toBe(450_000);
    expect(proratedRent(RENT, '2026-12', '2026-12-17', null, 'thirty_days')).toBe(450_000);
    expect(proratedRent(RENT, '2026-11', '2026-11-16', null, 'half_month')).toBe(450_000);
    expect(proratedRent(RENT, '2026-11', '2026-11-10', null, 'half_month')).toBe(RENT);
    expect(proratedRent(RENT, '2026-11', '2026-11-30', null, 'full_month')).toBe(RENT);
  });
  it('never exceeds monthly rent on a 31-day month under the 30-day rule', () => {
    expect(proratedRent(RENT, '2026-12', '2026-12-02', null, 'thirty_days')).toBe(RENT);
  });
  it('prorates a stay that starts and ends in one month', () => {
    expect(proratedRent(RENT, '2026-11', '2026-11-11', '2026-11-20', 'actual_days')).toBe(300_000);
  });
});

describe('invoice status', () => {
  const base = { total: 100, dueDate: '2026-11-05', today: '2026-11-01' };
  it('moves through the lifecycle', () => {
    expect(invoiceStatus({ ...base, paid: 0 })).toBe('unpaid');
    expect(invoiceStatus({ ...base, paid: 40 })).toBe('partial');
    expect(invoiceStatus({ ...base, paid: 100 })).toBe('paid');
    expect(invoiceStatus({ ...base, paid: 40, today: '2026-11-06' })).toBe('overdue');
    expect(invoiceStatus({ ...base, paid: 100, today: '2026-11-06' })).toBe('paid');
    expect(invoiceStatus({ ...base, paid: 0, cancelled: true })).toBe('cancelled');
  });
  it('is not overdue on the due date itself', () => {
    expect(invoiceStatus({ ...base, paid: 0, today: '2026-11-05' })).toBe('unpaid');
  });
});

describe('settlement', () => {
  it('refunds the deposit minus dues and damages', () => {
    const r = calculateSettlement({ outstanding: 300, depositHeld: 1000, advanceBalance: 0, damages: 200 });
    expect(r).toMatchObject({ depositUsedForDues: 300, refundable: 500, amountDue: 0 });
  });
  it('uses the advance before the deposit', () => {
    const r = calculateSettlement({ outstanding: 300, depositHeld: 1000, advanceBalance: 100, damages: 0 });
    expect(r).toMatchObject({ advanceUsed: 100, depositUsedForDues: 200, refundable: 800 });
  });
  it('reports money owed when dues and damages exceed the deposit', () => {
    const r = calculateSettlement({ outstanding: 900, depositHeld: 500, advanceBalance: 0, damages: 200 });
    expect(r).toMatchObject({ depositUsedForDues: 300, refundable: 0, amountDue: 600 });
  });
  it('adds overpayments and unused advance to the refund', () => {
    const r = calculateSettlement({ outstanding: -150, depositHeld: 500, advanceBalance: 50, damages: 0 });
    expect(r).toMatchObject({ refundable: 700, amountDue: 0 });
  });
});

describe('helpers', () => {
  it('formats rupees with Indian grouping', () => {
    expect(formatINR(12345600)).toBe('₹1,23,456');
    expect(formatINR(10000050)).toBe('₹1,00,000.50');
    expect(formatINR(99900)).toBe('₹999');
    expect(formatINR(-5000)).toBe('-₹50');
  });
  it('does not lose paise to floating point', () => {
    expect(toPaise('19.99')).toBe(1999);
    expect(toPaise('1,250.10')).toBe(125010);
  });
  it('clamps dates to short months', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(dueDateFor('2027-02', 31)).toBe('2027-02-28');
  });
  it('shows timestamps in India time and plain dates unchanged', () => {
    expect(formatDate('2026-10-31T19:30:00.000Z')).toBe('01 Nov 2026');
    expect(formatDate('2026-11-01')).toBe('01 Nov 2026');
  });
  it('normalises Indian phone numbers', () => {
    expect(phoneSchema.parse('+91 98765-43210')).toBe('9876543210');
    expect(phoneSchema.parse('09876543210')).toBe('9876543210');
    expect(phoneSchema.safeParse('12345').success).toBe(false);
  });
});
