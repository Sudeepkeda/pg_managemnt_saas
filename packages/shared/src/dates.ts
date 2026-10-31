/** Dates are plain 'YYYY-MM-DD' strings and periods are 'YYYY-MM'. Business dates follow India time. */
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function todayIST(now: Date = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function periodOf(date: string): string {
  return date.slice(0, 7);
}

export function daysInMonth(period: string): number {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function monthEnd(period: string): string {
  return `${period}-${String(daysInMonth(period)).padStart(2, '0')}`;
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function addMonthsToPeriod(period: string, months: number): string {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + months, 1));
  return d.toISOString().slice(0, 7);
}

/** Adds calendar months, clamping to the end of a shorter month (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(date: string, months: number): string {
  const period = addMonthsToPeriod(periodOf(date), months);
  const day = Math.min(Number(date.slice(8, 10)), daysInMonth(period));
  return `${period}-${String(day).padStart(2, '0')}`;
}

export function diffDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function dueDateFor(period: string, dueDay: number): string {
  const day = Math.min(Math.max(1, dueDay), daysInMonth(period));
  return `${period}-${String(day).padStart(2, '0')}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDate(date?: string | Date | null): string {
  if (!date) return '—';
  // Timestamps are instants, so they need converting to India time. Plain dates are shown as they are.
  const s = typeof date === 'string' && !date.includes('T') ? date : todayIST(new Date(date));
  const [y, m, d] = s.slice(0, 10).split('-');
  if (!y || !m || !d) return '—';
  return `${d} ${MONTHS[Number(m) - 1]} ${y}`;
}

export function formatPeriod(period?: string | null): string {
  if (!period) return '—';
  const [y, m] = period.split('-');
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

export function isValidDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
