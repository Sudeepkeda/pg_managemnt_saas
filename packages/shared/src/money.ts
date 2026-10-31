/** All money is stored and transported as integer paise. */
export function toPaise(rupees: number | string): number {
  const n = typeof rupees === 'string' ? Number(rupees.replace(/,/g, '').trim()) : rupees;
  if (!Number.isFinite(n)) return NaN;
  return Math.round(n * 100);
}

export function toRupees(paise: number): number {
  return paise / 100;
}

/** Indian digit grouping: 1,23,456.50. Written by hand so it behaves the same on Hermes and PDF output. */
export function formatINR(paise: number, symbol = '₹'): string {
  const negative = paise < 0;
  const abs = Math.abs(Math.round(paise));
  const whole = Math.floor(abs / 100).toString();
  const fraction = abs % 100;
  const lastThree = whole.slice(-3);
  const rest = whole.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${lastThree}` : lastThree;
  const decimals = fraction ? `.${fraction.toString().padStart(2, '0')}` : '';
  return `${negative ? '-' : ''}${symbol}${grouped}${decimals}`;
}
