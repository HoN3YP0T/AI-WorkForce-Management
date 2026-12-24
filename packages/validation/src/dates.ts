export const TIME_ZONE = 'Asia/Dubai';

/** Today's date in Dubai as YYYY-MM-DD. */
export function dubaiToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

function toUtcDay(isoDate: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) throw new Error(`Not a date: ${isoDate}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000;
}

/** Whole days from `today` to `date` (negative when it has passed). */
export function daysBetween(today: string, date: string): number {
  return toUtcDay(date) - toUtcDay(today);
}

/** Document expiry alert days. */
export const EXPIRY_ALERT_DAYS = [90, 60, 30, 7] as const;

export type ExpiryBand = 'expired' | 7 | 30 | 60 | 90 | 'ok';

/** Which alert band a document is in: the smallest alert day count that is at least the days left. */
export function expiryBand(today: string, expiresOn: string): ExpiryBand {
  const left = daysBetween(today, expiresOn);
  if (left < 0) return 'expired';
  for (const d of [...EXPIRY_ALERT_DAYS].sort((a, b) => a - b)) if (left <= d) return d;
  return 'ok';
}

/** "2027-03-14" -> "14 Mar 2027" */
export function formatDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!m) return isoDate;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${Number(m[3])} ${months[Number(m[2]) - 1]} ${m[1]}`;
}

/** Add days to a YYYY-MM-DD date. */
export function addDays(isoDate: string, days: number): string {
  const d = new Date(toUtcDay(isoDate) * 86_400_000 + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/** Monday of the week that holds the date. */
export function weekStart(isoDate: string): string {
  const day = new Date(toUtcDay(isoDate) * 86_400_000).getUTCDay(); // 0 = Sunday
  return addDays(isoDate, -((day + 6) % 7));
}

/** ISO weekday: 1 = Monday ... 7 = Sunday. */
export function isoWeekday(isoDate: string): number {
  const day = new Date(toUtcDay(isoDate) * 86_400_000).getUTCDay();
  return day === 0 ? 7 : day;
}

export const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export const WEEKDAY_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
export const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "2026-12-22" -> "Tuesday 22 December" */
export function longDay(isoDate: string): string {
  const [, m, d] = isoDate.split('-').map(Number);
  return `${WEEKDAY_LONG[isoWeekday(isoDate) - 1]} ${d} ${MONTHS_LONG[m! - 1]}`;
}

/** "2026-12-21", "2026-12-27" -> "21 to 27 December" */
export function rangeText(from: string, to: string): string {
  const [, m1, d1] = from.split('-').map(Number);
  const [, m2, d2] = to.split('-').map(Number);
  return m1 === m2 ? `${d1} to ${d2} ${MONTHS_LONG[m2! - 1]}` : `${d1} ${MONTHS_LONG[m1! - 1]} to ${d2} ${MONTHS_LONG[m2! - 1]}`;
}

/** Clock time in Dubai, "14:00", for a moment. */
export function dubaiTime(at: string | Date): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(at));
}

/** Date in Dubai, YYYY-MM-DD, for a moment. */
export function dubaiDate(at: string | Date): string {
  return dubaiToday(new Date(at));
}

/** A Dubai date and clock time as an ISO moment (Dubai is UTC+4 all year). */
export function dubaiMoment(isoDate: string, time: string): string {
  return new Date(`${isoDate}T${time}:00+04:00`).toISOString();
}

/** 95 -> "1 h 35 min", 40 -> "40 min" */
export function minutesText(mins: number): string {
  const m = Math.abs(Math.round(mins));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r} min`;
  return r ? `${h} h ${r} min` : `${h} h`;
}
