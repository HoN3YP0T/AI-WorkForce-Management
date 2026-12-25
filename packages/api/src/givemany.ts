// Pick staff and give them all the same duty. The database gives each duty by the same rules as every other one
// (give_duties), and can do a check first: the exact result, with nothing saved.
import type { SupabaseClient } from '@supabase/supabase-js';
import { check } from './check';
import { withoutLogin } from './work';

export type GiveWork = { area?: string; pickup_time?: string; pickup_place?: string; uniform?: string }
  & ({ shift: string } | { start: string; end: string; break: number });
export type GiveFail = { date: string; kind: 'busy' | 'same' | 'limit' | 'blocked'; can_move: boolean; reason: string };
export type GivePerson = {
  employee_id: string; staff_no: number; full_name: string; job_role_id: string; job: string;
  given: string[]; moved: number; failed: GiveFail[];
};
/** `no_login`: the people who got a duty but have no login, so no alert reached them. */
export type GiveResult = { duties: number; moved: number; people: GivePerson[]; sent: boolean; no_login: string[] };
export type GivePlan = { employeeIds: string[]; hotelId: string; dates: string[]; work: GiveWork; send: boolean; move?: boolean; reason?: string };

/** Many people go in small groups, so 1,000 staff never wait on one long step. `stop` ends it between groups (for a check that is out of date). */
export async function giveDuties(db: SupabaseClient, p: GivePlan, o: { check?: boolean; onProgress?: (done: number) => void; stop?: () => boolean } = {}): Promise<GiveResult> {
  const all: GiveResult = { duties: 0, moved: 0, people: [], sent: p.send, no_login: [] };
  const size = Math.min(100, Math.max(10, Math.floor(200 / p.dates.length)));
  for (let i = 0; i < p.employeeIds.length && !o.stop?.(); i += size) {
    const ids = p.employeeIds.slice(i, i + size);
    const r = check(await db.rpc('give_duties', {
      p_employee_ids: ids, p_hotel: p.hotelId, p_dates: p.dates, p_work: p.work, p_send: p.send,
      p_move: p.move ?? false, p_reason: p.reason?.trim() || null, p_check: o.check ?? false,
    })) as GiveResult;
    all.duties += r.duties;
    all.moved += r.moved;
    all.people.push(...r.people);
    o.onProgress?.(Math.min(i + size, p.employeeIds.length));
  }
  if (p.send && !o.check) all.no_login = await withoutLogin(db, all.people.filter((x) => x.given.length).map((x) => x.employee_id)).catch(() => []);
  return all;
}

/** Names of the people who got a duty but no alert, or null when everybody got one. */
export function notReached(results: GiveResult[], show = 20): string | null {
  const names = [...new Map(results.flatMap((r) => r.people.filter((x) => r.no_login.includes(x.employee_id))).map((x) => [x.employee_id, x.full_name])).values()];
  if (!names.length) return null;
  return `${names.length === 1 ? '1 person has' : `${names.length} people have`} no login yet, so no alert reached them. Please tell them yourself: ${names.slice(0, show).join(', ')}${names.length > show ? ` and ${names.length - show} more` : ''}.`;
}

export type GiveGroup = 'ready' | 'busy' | 'limit' | 'blocked';
/** Sorts people by what the office has to do: nothing, move them, give a reason, or leave them out. Somebody with several days can be ready for some of them. */
export function giveGroup(p: GivePerson): GiveGroup {
  if (p.given.length) return 'ready';
  if (p.failed.some((f) => f.can_move)) return 'busy';
  return p.failed.some((f) => f.kind === 'limit') ? 'limit' : 'blocked';
}
/** Why some days are missing, in one line. The same reason on several days is said once. */
export const giveWhy = (p: GivePerson): string => [...new Set(p.failed.map((f) => f.reason))].join('. ');
