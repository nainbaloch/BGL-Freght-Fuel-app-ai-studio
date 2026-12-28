const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function todayIso(): string {
  const d = new Date();
  return toIsoDate(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

export function toIsoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseIsoParts(iso: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

export function addDaysIso(iso: string, deltaDays: number): string {
  const parts = parseIsoParts(iso);
  if (!parts) return iso;
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + deltaDays));
  return toIsoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function formatMonthLabel(year: number, month: number): string {
  return `${MONTHS_LONG[month - 1] ?? ''} ${year}`.trim();
}

export function fmtDdMmmYy(iso: string | null | undefined): string {
  if (!iso) return '—';
  const p = parseIsoParts(iso);
  if (!p) return iso;
  return `${String(p.day).padStart(2, '0')}-${MONTHS_SHORT[p.month - 1]}-${String(p.year).slice(-2)}`;
}

export function fmtDdMmmYyyy(iso: string | null | undefined): string {
  if (!iso) return '—';
  const p = parseIsoParts(iso);
  if (!p) return iso;
  return `${String(p.day).padStart(2, '0')}-${MONTHS_SHORT[p.month - 1]}-${p.year}`;
}

export function fmtDdMmm(iso: string | null | undefined): string {
  if (!iso) return '—';
  const p = parseIsoParts(iso);
  if (!p) return iso;
  return `${String(p.day).padStart(2, '0')}-${MONTHS_SHORT[p.month - 1]}`;
}

export function fmtNum(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return '—';
  return value.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function fmtN0(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return Math.round(value).toLocaleString('en-US');
}

export function fmtMoney(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const sign = value < 0 ? '-' : '';
  return `${sign}Rs ${fmtNum(Math.abs(value), 2)}`;
}

export function fmtRs0(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const sign = value < 0 ? '-' : '';
  return `${sign}Rs ${fmtN0(Math.abs(value))}`;
}

export function fmtPkrPerTon(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return `PKR ${fmtNum(value, 2)}/T`;
}

export function fmtSignedPkrPerTon(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return `${value >= 0 ? '+PKR ' : '-PKR '}${fmtNum(Math.abs(value), 2)}/T`;
}

export function fmtSigned(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return '—';
  return `${value >= 0 ? '+' : '-'}${fmtNum(Math.abs(value), decimals)}`;
}

export function fmtPc(percentValue: number): string {
  if (!Number.isFinite(percentValue)) return '—';
  return `${percentValue >= 0 ? '+' : ''}${percentValue.toFixed(2)}%`;
}

export function fmtPctFromFraction(fraction: number): string {
  if (!Number.isFinite(fraction)) return '—';
  return fmtPc(fraction * 100);
}

/** Exact half-up rounding away from zero (Python Decimal ROUND_HALF_UP parity). */
export function roundHalfUp(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const sign = value < 0 ? -1 : 1;
  // Normalize shortest decimal representation to eliminate binary float artifacts (e.g., 10.5 * 1)
  const scaled = Number(`${Math.abs(value)}e0`);
  return sign * Math.floor(scaled + 0.5 + Number.EPSILON * 10);
}

export function round2(value: number): number {
  const sign = value < 0 ? -1 : 1;
  return (sign * Math.floor(Math.abs(value) * 100 + 0.5 + Number.EPSILON * 100)) / 100;
}

export function parseFiniteNumber(text: string | null | undefined): number | null {
  if (text == null) return null;
  const cleaned = text.trim().replace(/,/g, '');
  if (!cleaned) return null;
  const v = Number(cleaned);
  return Number.isFinite(v) ? v : null;
}

export function sanitizeCsvTextCell(v: string): string {
  if (!v) return v;
  const ch = v[0];
  return ch === '=' || ch === '+' || ch === '-' || ch === '@' || ch === '\t' || ch === '\r'
    ? `'${v}`
    : v;
}
