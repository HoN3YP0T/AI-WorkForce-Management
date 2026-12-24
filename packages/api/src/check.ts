/** An error with words for staff, keeping the database's message for logic. */
export class AppError extends Error {
  constructor(public raw: string) {
    super(friendlyError(raw));
  }
  /** A planning limit the owner may go over with a written reason. */
  get isPlanningLimit() {
    return this.raw.includes('APP_DUTY_LIMIT');
  }
}

/** Throw a readable error, or return the data. */
export function check<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new AppError(res.error.message);
  return res.data as T;
}

/** Supabase returns at most 1,000 rows for one request and says nothing about the rest. */
export const PAGE_ROWS = 1000;

/**
 * Every row of a list, asked for 1,000 at a time. Give the query a fixed order that ends in a
 * unique column, or a row can be missed between two pages.
 */
export async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE_ROWS) {
    const rows = check(await page(from, from + PAGE_ROWS - 1)) as T[];
    out.push(...rows);
    if (rows.length < PAGE_ROWS) return out;
  }
}

/** Turn database errors into words staff understand. */
export function friendlyError(message: string): string {
  if (message.includes('APP_EMAIL_NOT_REGISTERED') || message.includes('Database error saving new user'))
    return 'This email is not on a staff record. Ask HR to add it, then try again.';
  if (message.includes('employees_staff_no_key')) return 'That staff number is already used.';
  if (message.includes('employees_email_key')) return 'That email is already on another staff record.';
  if (message.includes('hotels_name_key')) return 'A hotel with that name already exists.';
  if (message.includes('row-level security') || message.includes('permission denied')) return 'You do not have permission to do this.';
  // Our own rule messages: "APP_DUTY_LIMIT: Already at 48 hours this week"
  const m = /APP_[A-Z_]+: (.*)$/s.exec(message);
  if (m) return m[1]!.trim();
  return message;
}

/** True when an error is a planning limit the owner may override with a reason. */
export function isPlanningLimit(e: unknown): boolean {
  return e instanceof AppError && e.isPlanningLimit;
}
