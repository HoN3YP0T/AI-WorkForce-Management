// Send staff to a hotel, the everyday job in one place: the hotel, the shift, the people, send.
// Nothing is planned before that, and the program chooses nobody: the office ticks who goes. The website and the
// office app share this.
import type { SupabaseClient } from '@supabase/supabase-js';
import { WEEKDAY_LONG, addDays, daysBetween, dubaiTime, dubaiToday, isoWeekday, longDay, weekStart } from '@workforce/validation';
import { check, friendlyError } from './check';
import { giveDuties, giveWhy, notReached, type GiveResult } from './givemany';
import { listJobRoles } from './index';
import { dayEmpty, dayGiven, dayNeed, dayShort, dayWants, needItems, setSchedule, shiftBegan, wantKey, weekSchedule, type ScheduleHotel } from './schedule';
import type { JobRole } from './types';
import { dutyTimes, listHotels, listShifts, type DutyStatus, type Hotel, type ShiftTemplate, type Suggestion } from './work';

/** Somebody who is on the roster there already. `key` is the job and shift, or null with other times. */
export type Going = { duty_id: string; employee_id: string; staff_no: number; full_name: string; status: DutyStatus; starts_at: string; ends_at: string; key: string | null };
export type SentDay = { people: number; cancelled: number; failed: string[]; quiet: string | null };
/** free: can go. move: has a duty somewhere else then, and can be moved. no: cannot go. */
export type SendKind = 'free' | 'move' | 'no';
export type SendPerson = { employee_id: string; staff_no: number; full_name: string; kind: SendKind; reason: string };
/** One hotel on one day. Everything here waits for the press on send. */
export type SendOrder = {
  hotelId: string; date: string;
  /** Null while it is loading. */
  going: Going[] | null;
  /** Who was ticked, for each job and shift. */
  picked: Record<string, SendPerson[]>;
  /** Duties to take back. */
  off: string[];
  /** Shifts that have started today: they stay as they are. */
  closed: string[];
  /** The last day before this one with staff there, to send the same team again. */
  before: { date: string; people: number } | null;
  /** Who of the same team cannot go. */
  note: string | null;
  sent: SentDay | null;
};
export type SendState = {
  date: string; hotelId: string | null; shiftId: string;
  /** The job on the screen, or null for everybody who was chosen. */
  jobId: string | null;
  jobs: JobRole[]; shifts: ShiftTemplate[]; contacts: Hotel[];
  /** Every hotel with the needs of the week of `date`. */
  hotels: ScheduleHotel[] | null;
  orders: Record<string, SendOrder>;
  /** The staff of a job for one hotel, day and shift, free ones first. */
  lists: Record<string, SendPerson[]>;
  sending: boolean;
  /** The team of another day is being checked. */
  copying: boolean;
  error: string | null;
};
/** One person on the list of a job. `on`: goes there. */
export type SendRow = { id: string; name: string; staff_no: number; key: string; job: string; on: boolean; kind: SendKind; reason: string; duty_id?: string; fixed: boolean; warn: boolean };

const id = (hotelId: string, date: string) => `${hotelId}|${date}`;
const dayOf = (date: string) => isoWeekday(date) - 1;
const said = (e: unknown) => friendlyError(e instanceof Error ? e.message : String(e));
const began = (g: Going) => Date.parse(g.starts_at) <= Date.now();
const people = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'person' : 'people'}`;
const listKey = (o: SendOrder, key: string) => `${o.hotelId}|${o.date}|${key}`;
const stay = (o: SendOrder, key?: string) => (o.going ?? []).filter((g) => (key === undefined || g.key === key) && !o.off.includes(g.duty_id));

/** Something was chosen here and not sent yet. */
export const sendChanged = (o: SendOrder) => o.off.length > 0 || Object.values(o.picked).some((p) => p.length > 0) || (o.going ?? []).some((g) => g.status === 'draft' && !began(g));
/** How many go: for one job in one shift, or for the whole day. */
export const sendCount = (o: SendOrder, key: string) => stay(o, key).length + (o.picked[key]?.length ?? 0);
export const sendTotal = (o: SendOrder) => stay(o).length + Object.values(o.picked).reduce((a, p) => a + p.length, 0);

/** What the button will do, in numbers. */
export function sendCounts(o: SendOrder): { send: number; cancel: number } {
  return {
    send: Object.values(o.picked).reduce((a, p) => a + p.length, 0) + stay(o).filter((g) => g.status === 'draft' && !began(g)).length,
    cancel: (o.going ?? []).filter((g) => o.off.includes(g.duty_id) && g.status !== 'draft').length,
  };
}
/** The words on the button, or null when there is nothing to do. */
export function sendLabel(o: SendOrder): string | null {
  const { send, cancel } = sendCounts(o);
  if (send && cancel) return `Send ${people(send)}, cancel ${cancel}`;
  if (send) return `Send ${people(send)}`;
  if (cancel) return `Cancel ${cancel} ${cancel === 1 ? 'duty' : 'duties'}`;
  return o.off.length ? 'Save' : null;
}
export const sentText = (s: SentDay) =>
  [s.people ? `Sent to ${people(s.people)}.` : '', s.cancelled ? `${s.cancelled} ${s.cancelled === 1 ? 'duty is' : 'duties are'} cancelled and the staff are told.` : ''].filter(Boolean).join(' ') || 'Saved.';

/** Ticked for another place on this day or the day next to it, and not sent yet. */
function taken(s: SendState, o: SendOrder, key: string): Map<string, string> {
  const m = new Map<string, string>(), shift = key.split('|')[1];
  for (const x of Object.values(s.orders)) if (Math.abs(daysBetween(x.date, o.date)) <= 1) for (const [k, list] of Object.entries(x.picked)) {
    const here = x.hotelId === o.hotelId && x.date === o.date, shift2 = k.split('|')[1]!;
    if (here && shift2 === shift) continue;
    if (x.date !== o.date && !clash(s, o.date, shift!, x.date, shift2)) continue;
    const where = here ? s.shifts.find((y) => y.id === shift2)?.name : s.hotels?.find((h) => h.id === x.hotelId)?.short;
    for (const p of list) m.set(p.employee_id, `Ticked for ${where ?? 'another hotel'}, not sent yet`);
  }
  return m;
}
/** Two shifts on days next to each other that run into each other, such as a night and the next morning. */
function clash(s: SendState, date: string, shift: string, date2: string, shift2: string): boolean {
  const at = (d: string, x: string) => { const t = s.shifts.find((y) => y.id === x); return t ? dutyTimes(d, t.start_time.slice(0, 5), t.end_time.slice(0, 5)) : null; };
  const a = at(date, shift), b = at(date2, shift2);
  return !!a && !!b && Date.parse(a.starts_at) < Date.parse(b.ends_at) && Date.parse(b.starts_at) < Date.parse(a.ends_at);
}

/** The list on the screen: who is going, then who is free, then who can be moved, then who cannot go. A name is looked for in every job. */
export function sendRows(s: SendState, o: SendOrder, find = ''): SendRow[] {
  const words = find.toLowerCase().split(/\s+/).filter(Boolean), fixed = o.closed.includes(s.shiftId);
  const jobs = words.length || !s.jobId ? s.jobs : s.jobs.filter((j) => j.id === s.jobId);
  const all = jobs.flatMap((j): SendRow[] => {
    const key = wantKey(j.id, s.shiftId), used = taken(s, o, key), going = (o.going ?? []).filter((g) => g.key === key), there = new Set(going.map((g) => g.employee_id));
    const picked = o.picked[key] ?? [], on = new Set(picked.map((p) => p.employee_id)), list = s.lists[listKey(o, key)] ?? [], known = new Set(list.map((p) => p.employee_id));
    return [
      ...going.map((g): SendRow => {
        const off = o.off.includes(g.duty_id);
        return { id: g.employee_id, name: g.full_name, staff_no: g.staff_no, key, job: j.name, on: !off, kind: 'free', duty_id: g.duty_id, fixed: fixed || began(g), warn: off,
          reason: off ? (g.status === 'draft' ? 'Taken off' : 'Gets an alert not to come') : g.status === 'draft' ? 'Not sent yet' : g.status === 'seen' ? 'Has confirmed' : 'Has been told' };
      }),
      ...[...picked.filter((p) => !known.has(p.employee_id)), ...list].filter((p) => !there.has(p.employee_id)).map((p): SendRow => {
        const other = on.has(p.employee_id) ? undefined : used.get(p.employee_id), kind = other ? 'no' : p.kind;
        return { id: p.employee_id, name: p.full_name, staff_no: p.staff_no, key, job: j.name, on: on.has(p.employee_id), kind, reason: other ?? p.reason, fixed: fixed || kind === 'no', warn: kind === 'move' };
      }),
    ];
  });
  // "ali" finds Ali Khan, not Sunita Malik.
  const rank = (r: SendRow) => (r.duty_id ? 0 : r.kind === 'free' ? 1 : r.kind === 'move' ? 2 : 3);
  if (words.length) return all.filter((r) => words.every((w) => ` ${r.name} ${r.staff_no}`.toLowerCase().includes(` ${w}`))).sort((x, y) => rank(x) - rank(y));
  return s.jobId ? all : all.filter((r) => r.on || (r.duty_id && r.warn));
}

export class SendBoard {
  private state: SendState = { date: addDays(dubaiToday(), 1), hotelId: null, shiftId: '', jobId: null, jobs: [], shifts: [], contacts: [], hotels: null, orders: {}, lists: {}, sending: false, copying: false, error: null };
  private listeners = new Set<() => void>();
  private turn = 0;
  private asked = new Map<string, Promise<SendPerson[]>>();
  private age = 0;
  constructor(private db: SupabaseClient) {}

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  get = () => this.state;
  private set(s: Partial<SendState>) { this.state = { ...this.state, ...s }; this.listeners.forEach((f) => f()); }
  private put(k: string, s: Partial<SendOrder>) { const o = this.state.orders[k]; if (o) this.set({ orders: { ...this.state.orders, [k]: { ...o, ...s } } }); }

  /** The order on the screen. */
  now(): SendOrder | null { return this.state.hotelId ? this.state.orders[id(this.state.hotelId, this.state.date)] ?? null : null; }
  hotel = () => this.state.hotels?.find((h) => h.id === this.state.hotelId);
  shiftsOf = (hotelId: string) => this.state.shifts.filter((s) => !s.hotel_id || s.hotel_id === hotelId);
  /** A shift that has started cannot be changed here. */
  began = (shiftId: string) => { const s = this.state.shifts.find((x) => x.id === shiftId); return !!s && shiftBegan(this.state.date, s); };
  /** Hotels where somebody was ticked for this day and nothing was sent. */
  waiting = () => Object.values(this.state.orders).filter((o) => o.date === this.state.date && sendChanged(o));
  /** The staff of the job on the screen are still being looked up. */
  loading(): boolean { const o = this.now(), j = this.state.jobId; return !o?.going || (!!j && !this.state.lists[listKey(o, wantKey(j, this.state.shiftId))]); }

  /** Opens a day, and a hotel when one is given. Who was ticked but not sent stays. */
  async open(p: { date?: string; hotelId?: string | null } = {}) {
    const date = p.date && p.date >= dubaiToday() ? p.date : this.state.date, week = weekStart(date);
    const other = week !== weekStart(this.state.date);
    // Leaving a hotel without a change forgets it, so it is fresh the next time.
    const orders = Object.fromEntries(Object.entries(this.state.orders).filter(([, o]) => sendChanged(o)));
    this.forget();
    this.set({ date, hotelId: p.hotelId === undefined ? this.state.hotelId : p.hotelId, error: null, orders, ...(other ? { hotels: null } : {}) });
    const mine = ++this.turn;
    try {
      const [hotels, base] = await Promise.all([
        weekSchedule(this.db, week),
        this.state.jobs.length ? null : Promise.all([listJobRoles(this.db), listShifts(this.db), listHotels(this.db, { activeOnly: true })]),
      ]);
      if (mine !== this.turn) return;
      this.set({ hotels, ...(base ? { jobs: base[0], shifts: base[1], contacts: base[2] } : {}) });
      if (this.state.hotelId) await this.load(this.state.hotelId, date);
    } catch (e) { if (mine === this.turn) this.set({ error: said(e) }); }
  }
  private forget() { this.age++; this.asked.clear(); this.set({ lists: {} }); }

  private async load(hotelId: string, date: string, keep?: Partial<SendOrder>) {
    const k = id(hotelId, date), h = this.state.hotels?.find((x) => x.id === hotelId);
    if (!h) return this.set({ hotelId: null });
    if (!this.state.orders[k]) this.set({ orders: { ...this.state.orders, [k]: { hotelId, date, going: null, picked: {}, off: [], closed: this.shiftsOf(hotelId).filter((s) => shiftBegan(date, s)).map((s) => s.id), before: null, note: null, sent: null } } });
    const [going, last] = await Promise.all([this.team(hotelId, date), this.db.from('duties').select('work_date').eq('hotel_id', hotelId).lt('work_date', date).neq('status', 'cancelled').not('employee_id', 'is', null).order('work_date', { ascending: false }).limit(200)]);
    const o = this.state.orders[k];
    if (!o) return;
    const days = (check(last) as { work_date: string }[]).map((d) => d.work_date);
    this.put(k, { ...keep, going, off: o.off.filter((d) => going.some((g) => g.duty_id === d)), before: days[0] ? { date: days[0], people: days.filter((d) => d === days[0]).length } : null });
    const now = this.state.orders[k]!;
    if (this.now() !== now) return;
    const shiftId = this.bestShift(now), jobId = this.state.jobs.some((j) => j.id === this.state.jobId) ? this.state.jobId : this.state.jobs[0]?.id ?? null;
    this.set({ shiftId, jobId: stay(now).length && !now.sent && !sendChanged(now) ? null : jobId });
    void this.look();
  }
  /** Who is on the roster of a hotel on a day. */
  private async team(hotelId: string, date: string): Promise<Going[]> {
    const post = new Map(this.state.hotels!.find((h) => h.id === hotelId)?.lines.map((l) => [l.post_id, wantKey(l.job_role_id, l.shift_template_id)]));
    return (check(await this.db.from('duties').select('id, employee_id, post_id, status, starts_at, ends_at, employees!duties_employee_id_fkey!inner(full_name, staff_no)')
      .eq('hotel_id', hotelId).eq('work_date', date).neq('status', 'cancelled').order('starts_at').order('id')) as unknown as
      { id: string; employee_id: string; post_id: string | null; status: DutyStatus; starts_at: string; ends_at: string; employees: { full_name: string; staff_no: number } }[])
      .map((d) => ({ duty_id: d.id, employee_id: d.employee_id, staff_no: d.employees.staff_no, full_name: d.employees.full_name, status: d.status, starts_at: d.starts_at, ends_at: d.ends_at, key: (d.post_id && post.get(d.post_id)) || null }))
      .sort((a, b) => a.full_name.localeCompare(b.full_name));
  }
  /** The shift that opens: the one before when it has people or nobody goes yet, else one with people. */
  private bestShift(o: SendOrder): string {
    const list = this.shiftsOf(o.hotelId), can = list.filter((s) => !this.began(s.id));
    const has = (s: ShiftTemplate) => this.state.jobs.some((j) => sendCount(o, wantKey(j.id, s.id)) > 0);
    const kept = can.find((s) => s.id === this.state.shiftId);
    return ((kept && has(kept) ? kept : undefined) ?? can.find(has) ?? kept ?? can[0] ?? list[0])?.id ?? '';
  }

  setShift(shiftId: string) { this.set({ shiftId }); void this.look(); }
  /** A job, or null to see everybody who goes. */
  setJob(jobId: string | null) { this.set({ jobId }); void this.look(); }

  /** Ticks a person, or takes the tick away. */
  async tick(r: SendRow) {
    const o = this.now();
    if (!o?.going || r.fixed) return;
    const k = id(o.hotelId, o.date);
    if (r.duty_id) return this.put(k, { off: r.on ? [...o.off, r.duty_id] : o.off.filter((d) => d !== r.duty_id), sent: null });
    const mine = o.picked[r.key] ?? [];
    if (r.on) return this.put(k, { picked: { ...o.picked, [r.key]: mine.filter((p) => p.employee_id !== r.id) }, sent: null });
    const p: SendPerson = { employee_id: r.id, staff_no: r.staff_no, full_name: r.name, kind: r.kind, reason: r.reason };
    this.put(k, { picked: { ...o.picked, [r.key]: [...mine, p] }, sent: null });
    this.set({ error: null });
    if (r.kind !== 'move') return;
    // Moving somebody is checked at once: the other duty may have started, or a rest rule may not allow it.
    try {
      const res = await giveDuties(this.db, { employeeIds: [r.id], hotelId: o.hotelId, dates: [o.date], work: { shift: r.key.split('|')[1]! }, send: true, move: true }, { check: true });
      const bad = res.people.find((x) => x.failed.length), now = this.state.orders[k];
      if (bad && now) { this.put(k, { picked: { ...now.picked, [r.key]: (now.picked[r.key] ?? []).filter((x) => x.employee_id !== r.id) } }); this.set({ error: `${r.name} cannot be moved. ${giveWhy(bad)}` }); }
    } catch (e) { this.set({ error: said(e) }); }
  }
  /** Everybody who goes there that day is taken off. */
  nobody() {
    const o = this.now();
    if (o?.going) this.put(id(o.hotelId, o.date), { picked: {}, off: o.going.filter((g) => !began(g)).map((g) => g.duty_id), note: null, sent: null });
  }

  /** Ticks the people who went there on `from` for the day `to`. Who cannot go is named. */
  async sameTeam(from: string, to: string) {
    const hotelId = this.state.hotelId, k = id(hotelId ?? '', to);
    if (!hotelId) return;
    this.set({ copying: true });
    if (to !== this.state.date) await this.open({ date: to, hotelId });
    try {
      const team = (await this.team(hotelId, from)).filter((g) => g.key), o = this.state.orders[k];
      if (!o?.going) return;
      const there = new Set(o.going.map((g) => g.employee_id)), picked = { ...o.picked }, not: string[] = [], day = `Was there on ${longDay(from)}`;
      // One check for each shift, by the same rules as sending.
      for (const shift of new Set(team.map((g) => g.key!.split('|')[1]!))) {
        if (o.closed.includes(shift)) continue;
        const mine = team.filter((g) => g.key!.endsWith(`|${shift}`) && !there.has(g.employee_id));
        const ok = new Set((mine.length ? (await giveDuties(this.db, { employeeIds: mine.map((g) => g.employee_id), hotelId, dates: [to], work: { shift }, send: true }, { check: true })).people : []).filter((x) => x.given.length).map((x) => x.employee_id));
        for (const g of mine) {
          if (!ok.has(g.employee_id) || taken(this.state, o, g.key!).has(g.employee_id)) { not.push(g.full_name); continue; }
          picked[g.key!] = [...(picked[g.key!] ?? []).filter((x) => x.employee_id !== g.employee_id), { employee_id: g.employee_id, staff_no: g.staff_no, full_name: g.full_name, kind: 'free', reason: day }];
        }
      }
      this.put(k, { picked, sent: null, note: not.length ? `${people(not.length)} of that team cannot go: ${not.slice(0, 8).join(', ')}${not.length > 8 ? ` and ${not.length - 8} more` : ''}.` : null });
      if (this.now() === this.state.orders[k]) this.set({ jobId: null, shiftId: this.bestShift(this.now()!) });
      void this.look();
    } catch (e) { this.set({ error: said(e) }); } finally { this.set({ copying: false }); }
  }

  /** Does what the screen shows. */
  async send(opts: { all?: boolean } = {}): Promise<void> {
    const list = opts.all ? this.waiting() : [this.now()].filter((o): o is SendOrder => !!o);
    this.set({ sending: true, error: null });
    for (const o of list) {
      const k = id(o.hotelId, o.date), h = this.state.hotels!.find((x) => x.id === o.hotelId)!;
      const res: GiveResult[] = [];
      let cancelled = 0, drafts = 0;
      try {
        // The places follow the people: what was changed here is what the hotel needs now.
        const wants = dayWants(h, dayOf(o.date)), gone = (o.going ?? []).filter((g) => o.off.includes(g.duty_id));
        for (const key of new Set([...Object.keys(o.picked).filter((x) => o.picked[x]!.length), ...gone.flatMap((g) => g.key ?? [])])) wants[key] = sendCount(o, key);
        const items = needItems(h, dayOf(o.date), o.date, wants);
        if (items.length) await setSchedule(this.db, items);
        const cut = gone.filter((g) => g.status === 'draft').map((g) => g.duty_id), tell = gone.filter((g) => g.status !== 'draft').map((g) => g.duty_id);
        if (cut.length) check(await this.db.from('duties').delete().in('id', cut));
        if (tell.length) check(await this.db.from('duties').update({ status: 'cancelled' }).in('id', tell));
        cancelled = tell.length;
        const ready = stay(o).filter((g) => g.status === 'draft' && !began(g)).map((g) => g.duty_id);
        if (ready.length) check(await this.db.from('duties').update({ status: 'sent' }).in('id', ready));
        drafts = ready.length;
        // One step for each shift, all jobs together.
        for (const s of this.shiftsOf(o.hotelId)) {
          const mine = Object.entries(o.picked).filter(([key]) => key.endsWith(`|${s.id}`)).flatMap(([, p]) => p);
          for (const move of [false, true]) {
            const ids = mine.filter((p) => (p.kind === 'move') === move).map((p) => p.employee_id);
            if (ids.length) res.push(await giveDuties(this.db, { employeeIds: ids, hotelId: o.hotelId, dates: [o.date], work: { shift: s.id }, send: true, move }));
          }
        }
        this.put(k, { off: [], picked: {}, note: null });
      } catch (e) { this.set({ error: `${h.name}: ${said(e)}` }); }
      const sent: SentDay = {
        people: drafts + res.reduce((a, r) => a + r.duties, 0), cancelled,
        failed: res.flatMap((r) => r.people.filter((p) => p.failed.length).map((p) => `${p.full_name}: ${giveWhy(p)}`)), quiet: notReached(res),
      };
      try {
        this.set({ hotels: await weekSchedule(this.db, weekStart(o.date)) });
        this.forget();
        if (!this.state.error) this.put(k, { sent });
        await this.load(o.hotelId, o.date);
      } catch (e) { this.set({ error: said(e) }); }
    }
    this.set({ sending: false, ...(this.now()?.sent ? { jobId: null } : {}) });
  }

  /* ---------- Who can go ---------- */

  /** The staff of one job: free first, the ones who know the hotel on top. Nobody is chosen. */
  private staff(o: SendOrder, key: string): Promise<SendPerson[]> {
    const k = listKey(o, key), have = this.asked.get(k);
    if (have) return have;
    const [jobId, shiftId] = key.split('|') as [string, string], s = this.state.shifts.find((x) => x.id === shiftId)!;
    const at = dutyTimes(o.date, s.start_time.slice(0, 5), s.end_time.slice(0, 5)), age = this.age;
    const p = (async () => {
      const list = (check(await this.db.rpc('fill_suggestions', { p_hotel: o.hotelId, p_starts: at.starts_at, p_ends: at.ends_at, p_break: s.break_minutes, p_job_role: jobId, p_skill_ids: [], p_language_ids: [], p_is_outdoor: false, p_limit: 1000 })) as Suggestion[])
        .map((x): SendPerson => {
          // Limits such as hours a day count the other duty too, so for somebody who is busy they are checked when the person is ticked.
          const busy = x.problems.find((y) => y.rule === 'clash'), stop = x.problems.find((y) => y.hard && y.rule !== 'clash');
          return { employee_id: x.employee_id, staff_no: x.staff_no, full_name: x.full_name, reason: stop?.message ?? busy?.message ?? x.reason, kind: !x.problems.length ? 'free' : busy && !stop ? 'move' : 'no' };
        });
      if (age === this.age) this.set({ lists: { ...this.state.lists, [k]: list } });
      return list;
    })();
    this.asked.set(k, p);
    p.catch(() => { if (this.asked.get(k) === p) this.asked.delete(k); });
    return p;
  }
  /** Looks up the job on the screen, then the other jobs, so a name is found in all of them. */
  private async look() {
    const o = this.now(), { shiftId, jobId } = this.state;
    if (!o?.going || !shiftId || o.closed.includes(shiftId)) return;
    const here = () => this.now()?.hotelId === o.hotelId && this.now()?.date === o.date && this.state.shiftId === shiftId;
    try {
      for (const j of [...this.state.jobs].sort((a, b) => Number(b.id === jobId) - Number(a.id === jobId))) { if (!here()) return; await this.staff(o, wantKey(j.id, shiftId)); }
    } catch (e) { if (here()) this.set({ error: said(e) }); }
  }
}

/* ---------- Words ---------- */

/** What the list says beside a hotel. Nothing before staff are sent; "8 of 9 going" when somebody dropped out. */
export function hotelLine(h: ScheduleHotel, date: string, o?: SendOrder): { text: string; tone: 'todo' | 'wait' | 'ok' | 'none' } {
  const i = dayOf(date), need = dayNeed(h, i), empty = dayEmpty(h, i, date), given = dayGiven(h, i);
  if (o && sendChanged(o)) return { text: 'Not sent yet', tone: 'wait' };
  if (!given) return { text: need ? `${need} planned` : '', tone: 'none' };
  return empty ? { text: `${need - empty - dayShort(h, i, date)} of ${need} going`, tone: 'todo' } : { text: `${given} going`, tone: 'ok' };
}
/** The hotels of a day in two groups: staff are sent, and nobody goes yet. */
export function hotelGroups(s: SendState, find: string) {
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const list = (s.hotels ?? []).filter((h) => words.every((w) => `${h.name} ${h.short}`.toLowerCase().includes(w))).map((h) => ({ h, ...hotelLine(h, s.date, s.orders[id(h.id, s.date)]), sent: dayGiven(h, dayOf(s.date)) > 0 }));
  return [{ title: 'Staff sent', rows: list.filter((x) => x.sent) }, { title: 'Unplanned', rows: list.filter((x) => !x.sent) }].filter((g) => g.rows.length);
}
/** Who was ticked and not sent yet, one line for each shift: "Morning: 3 Steward, 2 Housekeeping". */
export function chosenLines(s: SendState, o: SendOrder): string[] {
  return s.shifts.map((x) => {
    const jobs = s.jobs.map((j) => ({ n: (o.picked[wantKey(j.id, x.id)] ?? []).length, name: j.name })).filter((j) => j.n);
    return jobs.length ? `${x.name}: ${jobs.map((j) => `${j.n} ${j.name}`).join(', ')}` : '';
  }).filter(Boolean);
}
/** "Same team as Thursday", or with the date when it is longer ago. */
export const sameTeamText = (o: SendOrder) => (o.before ? `Same team as ${daysBetween(o.before.date, o.date) < 7 ? WEEKDAY_LONG[isoWeekday(o.before.date) - 1] : longDay(o.before.date)} (${o.before.people})` : '');
/** The staff of a day for the hotel, ready for WhatsApp. */
export function dayList(s: SendState, o: SendOrder): string {
  const h = s.hotels?.find((x) => x.id === o.hotelId), told = (o.going ?? []).filter((g) => g.status !== 'draft');
  if (!h || !told.length) return '';
  const time = (g: Going) => `${dubaiTime(g.starts_at)} to ${dubaiTime(g.ends_at)}`;
  const shifts = [...new Set(told.map(time))].sort();
  return [`*${h.name}, ${longDay(o.date)}*`, ...shifts.map((t) => {
    const mine = told.filter((g) => time(g) === t), jobs = [...new Set(mine.map((g) => g.key?.split('|')[0] ?? ''))].sort((a, b) => s.jobs.findIndex((j) => j.id === a) - s.jobs.findIndex((j) => j.id === b));
    return [`*${t}*`, ...jobs.map((id2) => {
      const who = mine.filter((g) => (g.key?.split('|')[0] ?? '') === id2);
      return [`${s.jobs.find((j) => j.id === id2)?.name ?? 'Other'} (${who.length})`, ...who.map((g, i) => `${i + 1}. ${g.full_name}, staff no. ${g.staff_no}`)].join('\n');
    })].join('\n');
  })].join('\n\n');
}
