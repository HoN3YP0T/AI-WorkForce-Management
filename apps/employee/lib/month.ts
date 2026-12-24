import { addDays, dubaiToday } from '@workforce/validation';

export const firstOfMonth = (d = dubaiToday()) => d.slice(0, 8) + '01';
export function shiftMonth(first: string, by: number): string {
  const y = Number(first.slice(0, 4));
  const m = Number(first.slice(5, 7)) - 1 + by;
  const ny = y + Math.floor(m / 12);
  const nm = ((m % 12) + 12) % 12 + 1;
  return `${ny}-${String(nm).padStart(2, '0')}-01`;
}
export const lastOfMonth = (first: string) => addDays(shiftMonth(first, 1), -1);
