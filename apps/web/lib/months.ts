import { dubaiToday } from '@workforce/validation';

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** '2026-12-01' moved by whole months. */
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y!, m! - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
}
export const thisMonth = () => `${dubaiToday().slice(0, 7)}-01`;
export const monthTitle = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
/** A month from the address bar, or the one given. */
export const monthParam = (value: string | null, otherwise: string) => (value && /^\d{4}-(0[1-9]|1[0-2])-01$/.test(value) ? value : otherwise);
