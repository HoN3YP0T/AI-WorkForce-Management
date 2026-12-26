// A hotel's message, from pasted text to sent duties: read it, find the best free people for each request,
// let the office change anything, send, and write the answer for the hotel. The website and the office app share this.
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  WEEKDAY_LONG, addDays, daysBetween, dubaiTime, dubaiToday, isoWeekday, longDay, matchShift, readHotelMessage,
  type HotelRequest, type ReadContext,
} from '@workforce/validation';
import { listJobRoles } from './index';
import { check, friendlyError } from './check';
import { giveDuties, giveWhy, type GivePerson, type GiveResult, type GiveWork } from './givemany';
import { askForStaff } from './schedule';
import { dutyTimes, listHotels, listShifts, listSkills, type Suggestion } from './work';

/** free: every day. part: only some of the days. move: works elsewhere then and can be moved. limit: over 48 hours or another planning limit. */
export type FreeKind = 'free' | 'part' | 'move' | 'limit';
export type FreePerson = {
  kind: FreeKind; employee_id: string; staff_no: number; full_name: string; job: string; reason: string; days: number;
  /** Speaks the language the message asks for. */
  fits: boolean;
};
export type HotelOrder = HotelRequest & {
  key: number;
  /** Who is free, best first. Null while it is looking. */
  people: FreePerson[] | null;
  picked: string[];
  /** Staff of this job already on the roster there on the first day, so nobody is sent twice: "9 (14:00 to 23:00)". */
  planned: string | null;
  error: string | null;
};
export type SentOrder = { order: HotelOrder; hotel: string; job: string | null; people: FreePerson[]; result: GiveResult | null; error: string | null };
export type MessageState = { read: boolean; orders: HotelOrder[]; notes: string[]; cancels: boolean;
  /** Why somebody goes over a limit, written by the owner. */
  reason: string };

export async function messageContext(db: SupabaseClient): Promise<ReadContext> {
  const [hotels, jobs, shifts, skills] = await Promise.all([listHotels(db, { activeOnly: true }), listJobRoles(db), listShifts(db), listSkills(db)]);
  return { today: dubaiToday(), hotels, jobs, shifts, skills };
}

const said = (e: unknown) => friendlyError(e instanceof Error ? e.message : String(e));
const work = (o: HotelRequest): GiveWork => {
  if (o.shiftId) return { shift: o.shiftId };
  const [a, b] = [o.start, o.end].map((t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))) as [number, number];
  return { start: o.start, end: o.end, break: (b - a + 1440) % 1440 > 300 ? 60 : 0 };
};

const REASON = 'Checking who could come';
/**
 * The best people for one request, best first. Each one is checked for every day by the same rules as any other duty.
 * Only when too few are free, it also looks who could be moved from another duty and, for the owner, who would go over a limit.
 */
export async function freeFor(db: SupabaseClient, o: HotelRequest, opts: { avoid?: Set<string>; first?: Set<string>; over?: boolean; hotelShort?: string } = {}): Promise<FreePerson[]> {
  if (!o.hotelId || !o.dates.length) return [];
  const { hotelId, dates } = o, w = work(o);
  const at = dutyTimes(dates[0]!, o.start, o.end);
  const all = (check(await db.rpc('fill_suggestions', {
    p_hotel: hotelId, p_starts: at.starts_at, p_ends: at.ends_at, p_break: 60, p_job_role: o.jobId, p_skill_ids: [], p_language_ids: o.skillIds, p_is_outdoor: false, p_limit: 400,
  })) as Suggestion[]).filter((x) => !opts.avoid?.has(x.employee_id))
    .sort((a, b) => Number(opts.first?.has(b.employee_id) ?? false) - Number(opts.first?.has(a.employee_id) ?? false));
  const by = new Map(all.map((x) => [x.employee_id, x]));
  const clean = all.filter((x) => !x.blocked && !x.needs_override).slice(0, o.count * 2 + 20);
  const rest = all.filter((x) => !clean.includes(x)).slice(0, 100);
  const test = async (ids: string[], how: { move?: boolean; reason?: string } = {}) =>
    ids.length ? (await giveDuties(db, { employeeIds: ids, hotelId, dates, work: w, send: true, ...how }, { check: true })).people : [];
  const row = (p: GivePerson, kind: FreeKind, reason: string): FreePerson => {
    const x = by.get(p.employee_id)!;
    return { kind, employee_id: x.employee_id, staff_no: x.staff_no, full_name: x.full_name, job: x.job_role, reason, days: p.given.length, fits: x.has_skills };
  };
  const rank = new Map(all.map((x, i) => [x.employee_id, i]));
  const sorted = (l: FreePerson[]) => l.sort((a, b) => Number(b.fits) - Number(a.fits) || b.days - a.days || rank.get(a.employee_id)! - rank.get(b.employee_id)!);

  const first = await test(clean.map((x) => x.employee_id));
  const free = sorted(first.filter((p) => p.given.length === dates.length).map((p) => row(p, 'free', by.get(p.employee_id)!.reason)));
  if (free.filter((p) => p.fits).length >= o.count) return free;

  const others = [...first.filter((p) => p.given.length < dates.length), ...(await test(rest.map((x) => x.employee_id)))];
  const part = sorted(others.filter((p) => p.given.length).map((p) => row(p, 'part', `${p.given.length} of ${dates.length} days. ${giveWhy(p)}`)));
  const none = others.filter((p) => !p.given.length);
  const some = o.count + 10;
  const why = new Map(none.map((p) => [p.employee_id, giveWhy(p)]));
  const best = (l: GivePerson[]) => l.sort((a, b) => rank.get(a.employee_id)! - rank.get(b.employee_id)!).slice(0, some).map((p) => p.employee_id);
  const again = async (l: GivePerson[], kind: FreeKind, how: { move?: boolean; reason?: string }) =>
    sorted((await test(best(l), how)).filter((p) => p.given.length === dates.length).map((p) => row(p, kind, why.get(p.employee_id)!)));
  // Moving somebody who already works in this hotel would only empty another place there.
  const here = (p: GivePerson) => !!opts.hotelShort && p.failed.some((f) => f.reason.endsWith(` at ${opts.hotelShort}`));
  const move = await again(none.filter((p) => p.failed.every((f) => f.can_move) && !here(p)), 'move', { move: true });
  const limit = opts.over ? await again(none.filter((p) => p.failed.every((f) => f.kind === 'limit')), 'limit', { reason: REASON }) : [];
  return [...free, ...part, ...move, ...limit];
}

async function plannedThere(db: SupabaseClient, o: HotelRequest): Promise<string | null> {
  const rows = check(await db.from('duties').select('starts_at, ends_at, employees!duties_employee_id_fkey!inner(job_role_id)')
    .eq('hotel_id', o.hotelId!).eq('work_date', o.dates[0]!).neq('status', 'cancelled').eq('employees.job_role_id', o.jobId!)) as { starts_at: string; ends_at: string }[];
  const by = new Map<string, number>();
  for (const d of rows) { const t = `${dubaiTime(d.starts_at)} to ${dubaiTime(d.ends_at)}`; by.set(t, (by.get(t) ?? 0) + 1); }
  return [...by].sort(([a], [b]) => a.localeCompare(b)).map(([t, n]) => `${n} (${t})`).join(', ') || null;
}

/** Everything on the screen, without the screen: both apps draw this and call the same steps. */
export class MessageBoard {
  private state: MessageState = { read: false, orders: [], notes: [], cancels: false, reason: '' };
  private listeners = new Set<() => void>();
  private next = 1;
  private busy = false;
  private wait: ReturnType<typeof setTimeout> | undefined;
  /** `over`: this person may go over a planning limit with a written reason (the owner). */
  constructor(private db: SupabaseClient, readonly ctx: ReadContext, private over = false) {}

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  get = () => this.state;
  private set(s: Partial<MessageState>) { this.state = { ...this.state, ...s }; this.listeners.forEach((f) => f()); }
  private put(key: number, s: Partial<HotelOrder>) { this.set({ orders: this.state.orders.map((o) => (o.key === key ? { ...o, ...s } : o)) }); }

  read(text: string) {
    const m = readHotelMessage(text, this.ctx);
    this.set({ read: true, notes: m.notes, cancels: m.cancels, orders: m.requests.map((r) => this.fresh(r)) });
    this.look(0);
  }
  /** One more request, made by hand. */
  add() {
    const last = this.state.orders[this.state.orders.length - 1];
    const s = this.ctx.shifts[0];
    this.set({ read: true, orders: [...this.state.orders, this.fresh(last ? { ...last, skillIds: [], check: [] } : {
      hotelId: null, jobId: this.ctx.jobs[0]?.id ?? null, count: 1, dates: [addDays(this.ctx.today, 1)], start: s?.start_time.slice(0, 5) ?? '07:00', end: s?.end_time.slice(0, 5) ?? '16:00',
      shiftId: s?.id ?? null, skillIds: [], check: [],
    })] });
    this.look(0);
  }
  remove(key: number) { this.set({ orders: this.state.orders.filter((o) => o.key !== key) }); }
  clear() { this.set({ read: false, orders: [], notes: [], cancels: false, reason: '' }); }

  /** Any change looks for people again. What the office sets by hand needs no "check this" any more. */
  change(key: number, s: Partial<HotelRequest>) {
    const o = this.state.orders.find((x) => x.key === key);
    if (!o) return;
    const now = { ...o, ...s };
    const timed = s.start !== undefined || s.end !== undefined || s.hotelId !== undefined;
    this.put(key, {
      ...s, ...(timed ? { shiftId: matchShift(this.ctx, now.hotelId, now.start, now.end) } : {}), people: null, picked: [], planned: null, error: null,
      check: o.check.filter((c) => !(s.dates && /\bday\b|days\b|urgent/.test(c)) && !((s.start ?? s.end) && /time|am or pm|hours/.test(c)) && !(s.hotelId && /hotel/.test(c)) && !(s.count && /how many|message says \d|100 people/.test(c))),
    });
    this.look(300);
  }
  toggle(key: number, id: string) {
    const o = this.state.orders.find((x) => x.key === key);
    if (o) this.put(key, { picked: o.picked.includes(id) ? o.picked.filter((x) => x !== id) : [...o.picked, id] });
  }

  /** Ticks the best people who could be moved until the request is full. */
  fill(key: number) {
    const o = this.state.orders.find((x) => x.key === key);
    if (!o?.people) return;
    const more = o.people.filter((p) => p.fits && !o.picked.includes(p.employee_id) && (p.kind === 'free' || p.kind === 'move'));
    this.put(key, { picked: [...o.picked, ...more.slice(0, Math.max(0, o.count - o.picked.length)).map((p) => p.employee_id)] });
  }
  setReason(reason: string) { this.set({ reason }); }
  /** Somebody over a limit is ticked, and the reason is still missing. */
  needsReason() { return this.state.reason.trim().length < 5 && this.state.orders.some((o) => o.people?.some((p) => p.kind === 'limit' && o.picked.includes(p.employee_id))); }

  /** Gives the duties. One request that fails does not stop the others. */
  async send(sendNow: boolean): Promise<SentOrder[]> {
    const out: SentOrder[] = [];
    for (const o of this.state.orders.filter((x) => x.hotelId && x.picked.length)) {
      const hotel = this.ctx.hotels.find((h) => h.id === o.hotelId)!.name;
      const row = { order: o, hotel, job: this.ctx.jobs.find((j) => j.id === o.jobId)?.name ?? null, people: (o.people ?? []).filter((p) => o.picked.includes(p.employee_id)) };
      const sum: GiveResult = { duties: 0, moved: 0, people: [], sent: sendNow, no_login: [] };
      let error: string | null = null;
      // The request goes on the weekly schedule first, so the places nobody could fill stay in view.
      if (o.shiftId && o.jobId) await askForStaff(this.db, { hotelId: o.hotelId!, jobId: o.jobId, shiftId: o.shiftId, dates: o.dates, count: o.count }).catch((e) => { error = said(e); });
      for (const how of [{ for: ['free', 'part'] }, { for: ['move'], move: true }, { for: ['limit'], reason: this.state.reason }]) {
        const ids = row.people.filter((p) => how.for.includes(p.kind)).map((p) => p.employee_id);
        if (!ids.length) continue;
        try {
          const r = await giveDuties(this.db, { employeeIds: ids, hotelId: o.hotelId!, dates: o.dates, work: work(o), send: sendNow, move: how.move, reason: how.reason });
          sum.duties += r.duties; sum.moved += r.moved; sum.people.push(...r.people); sum.no_login.push(...r.no_login);
        } catch (e) { error = said(e); }
      }
      out.push({ ...row, result: sum.people.length ? sum : null, error });
    }
    return out;
  }

  private fresh(r: HotelRequest): HotelOrder { return { ...r, key: this.next++, people: null, picked: [], planned: null, error: null }; }
  private look(ms: number) { clearTimeout(this.wait); this.wait = setTimeout(() => { void this.find(); }, ms); }
  /** One request after the other, so nobody is picked for two that touch. */
  private async find() {
    if (this.busy) return;
    this.busy = true;
    try {
      for (let o = this.open(); o; o = this.open()) {
        const { key } = o;
        const near = (a: HotelOrder) => a.dates.some((d) => o!.dates.some((e) => Math.abs(daysBetween(d, e)) <= 1));
        const avoid = new Set(this.state.orders.filter((x) => x.key !== key && near(x)).flatMap((x) => x.picked));
        let found: Partial<HotelOrder>;
        try {
          const people = await freeFor(this.db, o, { avoid, over: this.over, hotelShort: this.ctx.hotels.find((h) => h.id === o!.hotelId)?.short_name });
          const planned = o.jobId ? await plannedThere(this.db, o).catch(() => null) : null;
          found = { people, planned, picked: people.filter((p) => p.fits && p.kind === 'free').slice(0, o.count).map((p) => p.employee_id) };
        } catch (e) { found = { people: [], error: said(e) }; }
        if (this.state.orders.find((x) => x.key === key) === o) this.put(key, found);   // changed meanwhile: look again
      }
    } finally { this.busy = false; }
  }
  private open() { return this.state.orders.find((o) => !o.people && o.hotelId); }
}

/* ---------- Words ---------- */

/** The groups below the picked people, in this order. */
export const FREE_GROUPS: { kind: FreeKind; title: string; note?: string }[] = [
  { kind: 'free', title: 'Also free' },
  { kind: 'part', title: 'Free on some of the days' },
  { kind: 'move', title: 'Work somewhere else that day', note: 'Tick somebody to move them here. Their old place becomes empty.' },
  { kind: 'limit', title: 'Over a limit', note: 'Only with your written reason.' },
];
/** How many people are still missing, and how many of them could be moved here. */
export function stillMissing(o: HotelOrder): { missing: number; movable: number } {
  const missing = Math.max(0, o.count - o.picked.length);
  return { missing, movable: Math.min(missing, (o.people ?? []).filter((p) => p.fits && p.kind === 'move' && !o.picked.includes(p.employee_id)).length) };
}
/** "Already on the roster there tomorrow: 9 (14:00 to 23:00)." */
export const plannedText = (o: HotelOrder, today: string) =>
  o.planned && `Already on the roster there ${o.dates[0] === today ? 'today' : o.dates[0] === addDays(today, 1) ? 'tomorrow' : `on ${daysText([o.dates[0]!])}`}: ${o.planned}. These come on top.`;

/** "Fri 25 Dec", or "26 to 28 December" when the days follow each other. */
export function daysText(dates: string[], long = false): string {
  const d = [...dates].sort();
  const short = (x: string) => longDay(x).replace(/^(\w{3})\w* (\d+) (\w{3})\w*$/, '$1 $2 $3');
  const one = long ? longDay : short;
  if (d.length === 1) return one(d[0]!);
  if (d.length > 2 && daysBetween(d[0]!, d[d.length - 1]!) === d.length - 1) return `${one(d[0]!)} to ${one(d[d.length - 1]!)}`;
  return d.length < 4 ? `${d.slice(0, -1).map(one).join(', ')} and ${one(d[d.length - 1]!)}` : `${d.length} days, ${one(d[0]!)} to ${one(d[d.length - 1]!)}`;
}
export const shortDay = (d: string, today: string) =>
  d === today ? 'Today' : d === addDays(today, 1) ? 'Tomorrow' : `${WEEKDAY_LONG[isoWeekday(d) - 1]!.slice(0, 3)} ${Number(d.slice(8))}`;
/** "waiters", "housekeeping staff", "people" */
export function jobText(job: string | null, n: number): string {
  if (!job) return n === 1 ? 'person' : 'people';
  const j = job.toLowerCase();
  return /ing$|desk$|office$/.test(j) ? `${j} staff` : n === 1 ? j : `${j}s`;
}

/** The answer for one hotel, ready for WhatsApp: who comes, with staff numbers and times, and what is still missing. */
export function hotelReply(sent: SentOrder[]): string {
  const parts = sent.flatMap((s) => {
    const given = new Map((s.result?.people ?? []).map((p) => [p.employee_id, p.given]));
    const people = s.people.filter((p) => given.get(p.employee_id)?.length);
    if (!people.length) return [];
    const missing = s.order.count - people.length;
    return [[
      `*${daysText(s.order.dates, true)}, ${s.order.start} to ${s.order.end}*`,
      `${people.length} ${jobText(s.job, people.length)}:`,
      ...people.map((p, i) => { const d = given.get(p.employee_id)!; return `${i + 1}. ${p.full_name}, staff no. ${p.staff_no}${d.length < s.order.dates.length ? ` (${daysText(d)} only)` : ''}`; }),
      ...(missing > 0 ? [`We are still looking for ${missing} more and will tell you soon.`] : []),
    ].join('\n')];
  });
  return parts.length ? [`Hello, here is the staff for ${sent[0]!.hotel}.`, ...parts, 'Thank you.'].join('\n\n') : '';
}
export const whatsappLink = (phone: string | null | undefined, text: string) => `https://wa.me/${(phone ?? '').replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;

/** Messages to try it with, made from the company's own hotels. */
export function messageExamples(ctx: ReadContext): { label: string; text: string }[] {
  const h = (i: number) => ctx.hotels[(i * 7 + 3) % Math.max(1, ctx.hotels.length)];
  if (!h(0)) return [];
  return [
    { label: 'A short one', text: `Hi, need 6 waiters tomorrow 6pm to 2am for ${h(0)!.short_name}` },
    { label: 'Two jobs, two days', text: `Good morning. ${h(1)!.name} needs 4 HK and 2 stewards for Saturday & Sunday, morning shift. Thanks` },
    { label: 'A list', text: `${h(2)!.name}\nDate: ${longDay(addDays(ctx.today, 4)).replace(/^\w+ /, '')}\nWaiter: 5 (5 PM - 1 AM)\nSteward: 2 (6 PM - 2 AM)\nDriver: 1 (4 PM - 1 AM)` },
    { label: 'In Hindi', text: `Kal 5 waiter chahiye shaam 6 baje se raat 2 baje tak, ${h(3)!.short_name}` },
  ];
}
