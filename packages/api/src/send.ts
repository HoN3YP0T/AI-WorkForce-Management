// Send staff to a hotel, the everyday job in one place: the hotel, the shift, the people, send.
// Nothing is planned before that. The program picks the best free people while the numbers are typed, or the office
// chooses the names. The website and the office app share this.
import type { SupabaseClient } from '@supabase/supabase-js';
import { addDays, daysBetween, dubaiTime, dubaiToday, isoWeekday, longDay, weekStart } from '@workforce/validation';
import { check, friendlyError } from './check';
import { giveDuties, giveWhy, notReached, type GiveResult } from './givemany';
import { freeFor, type FreePerson } from './hotelmessage';
import { listJobRoles } from './index';
import { dayEmpty, dayGiven, dayNeed, dayOn, dayShort, dayWants, likeBefore, needItems, setSchedule, shiftBegan, wantKey, wantsTotal, weekSchedule, type DayWants, type ScheduleHotel } from './schedule';
import type { JobRole } from './types';
import { listHotels, listShifts, type DutyStatus, type Hotel, type ShiftTemplate } from './work';

/** Somebody who is on the roster there already. `key` is the job and shift, or null with other times. */
export type Going = { duty_id: string; employee_id: string; staff_no: number; full_name: string; status: DutyStatus; starts_at: string; ends_at: string; key: string | null };
export type SentDay = { people: number; cancelled: number; failed: string[]; quiet: string | null };
/** One hotel on one day. Everything here waits for the press on send. */
export type SendOrder = {
  hotelId: string; date: string;
  /** Null while it is loading. */
  going: Going[] | null;
  wants: DayWants;
  picked: Record<string, FreePerson[]>;
  /** Duties to take back. */
  off: string[];
  /** Who was changed for somebody else: never picked again by itself. */
  no: string[];
  /** Who can come, best first, looked up for `asked` people. */
  free: Record<string, { asked: number; list: FreePerson[] }>;
  /** Goes first when free: the team of the day this one was copied from. */
  first: string[];
  /** Shifts that have started today: they stay as they are. */
  closed: string[];
  /** The office changed something here. */
  touched: boolean;
  sent: SentDay | null;
};
export type SendState = {
  date: string; hotelId: string | null; shiftId: string;
  jobs: JobRole[]; shifts: ShiftTemplate[]; contacts: Hotel[];
  /** Every hotel with the needs of the week of `date`. */
  hotels: ScheduleHotel[] | null;
  orders: Record<string, SendOrder>;
  sending: boolean; error: string | null;
};
export type SendRow = { key: string; want: number; stay: Going[]; picked: FreePerson[]; missing: number; looking: boolean; movable: FreePerson[] };

const id = (hotelId: string, date: string) => `${hotelId}|${date}`;
const dayOf = (date: string) => isoWeekday(date) - 1;
const said = (e: unknown) => friendlyError(e instanceof Error ? e.message : String(e));
const began = (g: Going) => Date.parse(g.starts_at) <= Date.now();

/** One job in one shift, worked out for the screen. */
export function sendRow(o: SendOrder, key: string): SendRow {
  const want = o.wants[key] ?? 0, picked = o.picked[key] ?? [];
  const stay = (o.going ?? []).filter((g) => g.key === key && !o.off.includes(g.duty_id));
  const missing = o.closed.includes(key.split('|')[1]!) ? 0 : Math.max(0, want - stay.length - picked.length), free = o.free[key];
  const used = new Set(picked.map((p) => p.employee_id));
  return { key, want, stay, picked, missing, looking: missing > 0 && (!free || free.asked < want - stay.length), movable: (free?.list ?? []).filter((p) => p.kind === 'move' && !used.has(p.employee_id)) };
}
const keys = (o: SendOrder) => [...new Set([...Object.keys(o.wants), ...Object.keys(o.picked)])];
const rows = (o: SendOrder) => keys(o).map((k) => sendRow(o, k));

/** What the button will do, in numbers. */
export function sendCounts(o: SendOrder): { send: number; cancel: number; missing: number; looking: boolean } {
  const r = rows(o), stay = (o.going ?? []).filter((g) => !o.off.includes(g.duty_id));
  return {
    send: r.reduce((a, x) => a + x.picked.length, 0) + stay.filter((g) => g.status === 'draft' && !began(g)).length,
    cancel: (o.going ?? []).filter((g) => o.off.includes(g.duty_id) && g.status !== 'draft').length,
    missing: r.reduce((a, x) => a + x.missing, 0), looking: !o.going || r.some((x) => x.looking),
  };
}
const people = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'person' : 'people'}`;
/** The words on the button, or null when there is nothing to do. */
export function sendLabel(o: SendOrder): string | null {
  const { send, cancel } = sendCounts(o);
  if (send && cancel) return `Send ${people(send)}, cancel ${cancel}`;
  if (send) return `Send ${people(send)}`;
  if (cancel) return `Cancel ${cancel} ${cancel === 1 ? 'duty' : 'duties'}`;
  return o.touched ? 'Save' : null;
}
export const sentText = (s: SentDay) =>
  [s.people ? `Sent to ${people(s.people)}.` : '', s.cancelled ? `${s.cancelled} ${s.cancelled === 1 ? 'duty is' : 'duties are'} cancelled and the staff are told.` : ''].filter(Boolean).join(' ') || 'Saved.';

export class SendBoard {
  private state: SendState = { date: addDays(dubaiToday(), 1), hotelId: null, shiftId: '', jobs: [], shifts: [], contacts: [], hotels: null, orders: {}, sending: false, error: null };
  private listeners = new Set<() => void>();
  private busy = false;
  private turn = 0;
  private wait: ReturnType<typeof setTimeout> | undefined;
  constructor(private db: SupabaseClient) {}

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  get = () => this.state;
  private set(s: Partial<SendState>) { this.state = { ...this.state, ...s }; this.listeners.forEach((f) => f()); }
  private put(k: string, s: Partial<SendOrder>) {
    const o = this.state.orders[k];
    if (!o) return;
    const n = { ...o, ...s };
    // Back to nobody, and nobody went there: the hotel is unplanned again.
    if (n.touched && n.going && !n.going.length && !Object.values(n.wants).some(Boolean) && !this.state.hotels?.some((h) => h.id === n.hotelId && dayNeed(h, dayOf(n.date)) > 0)) n.touched = false;
    this.set({ orders: { ...this.state.orders, [k]: n } });
  }

  /** The order on the screen. */
  now(): SendOrder | null { return this.state.hotelId ? this.state.orders[id(this.state.hotelId, this.state.date)] ?? null : null; }
  shiftsOf = (hotelId: string) => this.state.shifts.filter((s) => !s.hotel_id || s.hotel_id === hotelId);
  /** A shift that has started cannot be changed here. */
  began = (shiftId: string) => { const s = this.state.shifts.find((x) => x.id === shiftId); return !!s && shiftBegan(this.state.date, s); };
  /** Hotels where the office chose something for this day and did not send it. */
  waiting = () => Object.values(this.state.orders).filter((o) => o.touched && o.date === this.state.date);

  /** Opens a day, and a hotel when one is given. What was chosen but not sent stays. */
  async open(p: { date?: string; hotelId?: string | null } = {}) {
    const date = p.date && p.date >= dubaiToday() ? p.date : this.state.date, week = weekStart(date);
    const other = week !== weekStart(this.state.date);
    // Leaving a hotel without a change forgets it, so it is fresh the next time.
    const orders = Object.fromEntries(Object.entries(this.state.orders).filter(([, o]) => o.touched));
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
  close = () => this.set({ error: null });

  private async load(hotelId: string, date: string, keep?: Partial<SendOrder>) {
    const k = id(hotelId, date), h = this.state.hotels?.find((x) => x.id === hotelId);
    if (!h) return this.set({ hotelId: null });
    if (!this.state.orders[k]) this.set({ orders: { ...this.state.orders, [k]: { hotelId, date, going: null, wants: dayWants(h, dayOf(date)), picked: {}, off: [], no: [], free: {}, first: [], closed: this.shiftsOf(hotelId).filter((s) => shiftBegan(date, s)).map((s) => s.id), touched: false, sent: null } } });
    const post = new Map(h.lines.map((l) => [l.post_id, wantKey(l.job_role_id, l.shift_template_id)]));
    const going = (check(await this.db.from('duties').select('id, employee_id, post_id, status, starts_at, ends_at, employees!duties_employee_id_fkey!inner(full_name, staff_no)')
      .eq('hotel_id', hotelId).eq('work_date', date).neq('status', 'cancelled').order('starts_at').order('id')) as unknown as
      { id: string; employee_id: string; post_id: string | null; status: DutyStatus; starts_at: string; ends_at: string; employees: { full_name: string; staff_no: number } }[])
      .map((d) => ({ duty_id: d.id, employee_id: d.employee_id, staff_no: d.employees.staff_no, full_name: d.employees.full_name, status: d.status, starts_at: d.starts_at, ends_at: d.ends_at, key: (d.post_id && post.get(d.post_id)) || null }))
      .sort((a, b) => a.full_name.localeCompare(b.full_name));
    const o = this.state.orders[k];
    if (!o) return;
    // Nobody is taken away by opening a day: a place with too many people shows them all.
    const wants = { ...(keep?.wants ?? o.wants) };
    const off = o.off.filter((d) => going.some((g) => g.duty_id === d));
    for (const g of going) if (g.key && !off.includes(g.duty_id)) wants[g.key] = Math.max(wants[g.key] ?? 0, going.filter((x) => x.key === g.key && !off.includes(x.duty_id)).length);
    this.put(k, { ...keep, going, wants, off });
    const now = this.state.orders[k]!;
    if (this.now() === now) this.set({ shiftId: this.bestShift(now) });
    this.look(0);
  }
  /** The shift that opens: one with work left, else one with people, else the one of the hotel before. */
  private bestShift(o: SendOrder): string {
    const list = this.shiftsOf(o.hotelId), can = list.filter((s) => !this.began(s.id));
    const has = (s: ShiftTemplate, f: (r: SendRow) => boolean) => rows(o).some((r) => r.key.endsWith(`|${s.id}`) && f(r));
    const kept = can.find((s) => s.id === this.state.shiftId);
    return (can.find((s) => has(s, (r) => r.missing > 0)) ?? can.find((s) => has(s, (r) => r.want > 0)) ?? kept ?? can[0] ?? list[0])?.id ?? '';
  }

  setShift(shiftId: string) { this.set({ shiftId }); this.look(0); }

  /** How many of a job go there in the shift on the screen. More: the next best people. Fewer: the last ones picked go first. */
  setCount(jobId: string, n: number) {
    const o = this.now();
    if (!o?.going || this.began(this.state.shiftId)) return;
    this.change(o, wantKey(jobId, this.state.shiftId), Math.max(0, Math.min(200, Math.round(n) || 0)));
  }
  private change(o: SendOrder, key: string, n: number) {
    const mine = o.going!.filter((g) => g.key === key);
    let off = o.off, picked = o.picked[key] ?? [];
    const stay = () => mine.filter((g) => !off.includes(g.duty_id));
    // Somebody who was taken away a moment ago comes back before a new person.
    for (const g of mine) if (off.includes(g.duty_id) && !o.no.includes(g.employee_id) && stay().length + picked.length < n) off = off.filter((d) => d !== g.duty_id);
    picked = picked.slice(0, Math.max(0, n - stay().length));
    const sure = (g: Going) => (g.status === 'draft' ? 0 : g.status === 'sent' ? 1 : 2);
    const drop = stay().filter((g) => !began(g)).sort((a, b) => sure(a) - sure(b) || b.full_name.localeCompare(a.full_name)).slice(0, Math.max(0, stay().length - n));
    off = [...off, ...drop.map((g) => g.duty_id)];
    const wants = { ...o.wants, [key]: Math.max(n, mine.filter((g) => !off.includes(g.duty_id)).length) };
    if (!wants[key]) delete wants[key];
    this.put(id(o.hotelId, o.date), { wants, off, picked: { ...o.picked, [key]: picked }, touched: true, sent: null });
    this.pick(id(o.hotelId, o.date), key);
    this.look(250);
  }
  /** Everybody who goes there that day is taken off. */
  nobody() {
    const o = this.now();
    if (!o?.going) return;
    const stay = o.going.filter(began), wants: DayWants = {};
    for (const g of stay) if (g.key) wants[g.key] = (wants[g.key] ?? 0) + 1;
    this.put(id(o.hotelId, o.date), { wants, picked: {}, off: o.going.filter((g) => !began(g)).map((g) => g.duty_id), touched: true, sent: null });
  }
  /** Fills the numbers in from another day. Only when the office asks for it. */
  like() {
    const o = this.now(), h = this.hotel(), from = h && likeBefore(h, dayOf(this.state.date));
    if (!o?.going || !from) return;
    this.put(id(o.hotelId, o.date), { wants: Object.fromEntries(Object.entries(from.wants).filter(([k]) => !this.began(k.split('|')[1]!))), touched: true, sent: null });
    this.set({ shiftId: this.bestShift(this.now()!) });
    this.look(0);
  }
  hotel = () => this.state.hotels?.find((h) => h.id === this.state.hotelId);

  /** Somebody else in the place of one person. */
  swap(key: string, out: { duty_id?: string; employee_id: string }, by: FreePerson) {
    const o = this.now();
    if (!o) return;
    const picked = (o.picked[key] ?? []).filter((p) => p.employee_id !== by.employee_id);
    const at = picked.findIndex((p) => p.employee_id === out.employee_id);
    this.put(id(o.hotelId, o.date), {
      off: out.duty_id ? [...o.off, out.duty_id] : o.off, no: [...o.no.filter((x) => x !== by.employee_id), out.employee_id], touched: true, sent: null,
      picked: { ...o.picked, [key]: at < 0 ? [...picked, by] : picked.map((p, i) => (i === at ? by : p)) },
    });
  }
  /** Takes one person off. */
  drop(key: string, out: { duty_id?: string; employee_id: string }) {
    const o = this.now();
    if (!o) return;
    const want = Math.max(0, (o.wants[key] ?? 0) - 1);
    this.put(id(o.hotelId, o.date), {
      off: out.duty_id ? [...o.off, out.duty_id] : o.off, no: [...o.no, out.employee_id], touched: true, sent: null, wants: { ...o.wants, [key]: want },
      picked: { ...o.picked, [key]: (o.picked[key] ?? []).filter((p) => p.employee_id !== out.employee_id) },
    });
  }
  /** One more person, chosen by name. */
  add(key: string, by: FreePerson) {
    const o = this.now();
    if (!o?.going) return;
    const r = sendRow(o, key), picked = [...r.picked.filter((p) => p.employee_id !== by.employee_id), by];
    this.put(id(o.hotelId, o.date), { no: o.no.filter((x) => x !== by.employee_id), touched: true, sent: null, picked: { ...o.picked, [key]: picked }, wants: { ...o.wants, [key]: Math.max(r.want, r.stay.length + picked.length) } });
  }
  /** Fills what is still missing with people who can be moved from another duty. */
  moveHere(key: string) {
    const o = this.now();
    if (!o) return;
    const r = sendRow(o, key);
    this.put(id(o.hotelId, o.date), { picked: { ...o.picked, [key]: [...r.picked, ...r.movable.slice(0, r.missing)] }, touched: true });
  }
  /** Everybody who can take a place, best first. Who is chosen for this place already is in the list too. */
  async choices(key: string): Promise<FreePerson[]> {
    const o = this.now();
    if (!o) return [];
    const list = (await this.ask(o, key, 100)).filter((p) => p.kind === 'free' || p.kind === 'move'), there = new Set(list.map((p) => p.employee_id));
    return [...(o.picked[key] ?? []).filter((p) => !there.has(p.employee_id)), ...list];
  }

  /** The same numbers on another day of this hotel, with the same people first. People who go there already stay. */
  async same(date: string) {
    const from = this.now();
    if (!from) return;
    const first = [...(from.going ?? []).filter((g) => !from.off.includes(g.duty_id)).map((g) => g.employee_id), ...Object.values(from.picked).flat().map((p) => p.employee_id)];
    const wants = { ...from.wants }, k = id(from.hotelId, date);
    await this.open({ date, hotelId: from.hotelId });
    if (!this.state.orders[k]) return;
    this.put(k, { touched: true });
    await this.load(from.hotelId, date, { wants, first, free: {}, picked: {}, touched: true });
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
        const items = needItems(h, dayOf(o.date), o.date, o.wants);
        if (items.length) await setSchedule(this.db, items);
        const gone = (o.going ?? []).filter((g) => o.off.includes(g.duty_id));
        const cut = gone.filter((g) => g.status === 'draft').map((g) => g.duty_id), tell = gone.filter((g) => g.status !== 'draft').map((g) => g.duty_id);
        if (cut.length) check(await this.db.from('duties').delete().in('id', cut));
        if (tell.length) check(await this.db.from('duties').update({ status: 'cancelled' }).in('id', tell));
        cancelled = tell.length;
        const ready = (o.going ?? []).filter((g) => g.status === 'draft' && !o.off.includes(g.duty_id) && !began(g)).map((g) => g.duty_id);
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
        this.put(k, { off: [], picked: {}, free: {}, touched: false });
      } catch (e) { this.set({ error: `${h.name}: ${said(e)}` }); }
      const sent: SentDay = {
        people: drafts + res.reduce((a, r) => a + r.duties, 0), cancelled,
        failed: res.flatMap((r) => r.people.filter((p) => p.failed.length).map((p) => `${p.full_name}: ${giveWhy(p)}`)), quiet: notReached(res),
      };
      try {
        const hotels = await weekSchedule(this.db, weekStart(o.date)), fresh = hotels.find((x) => x.id === o.hotelId);
        this.set({ hotels });
        if (fresh && !this.state.orders[k]?.touched) this.put(k, { wants: dayWants(fresh, dayOf(o.date)), sent });
        await this.load(o.hotelId, o.date);
      } catch (e) { this.set({ error: said(e) }); }
    }
    this.set({ sending: false });
  }

  /* ---------- Picking ---------- */

  /** Picked for another place on this day or the day next to it, and not sent yet. */
  private used(k: string, key?: string): Set<string> {
    const o = this.state.orders[k]!;
    return new Set(Object.entries(this.state.orders).filter(([, x]) => Math.abs(daysBetween(x.date, o.date)) <= 1)
      .flatMap(([k2, x]) => Object.entries(x.picked).filter(([key2]) => !(k2 === k && key2 === key)).flatMap(([, p]) => p.map((y) => y.employee_id))));
  }
  /** Takes the next best people from what was looked up. */
  private pick(k: string, key: string) {
    const o = this.state.orders[k]!, r = sendRow(o, key), free = o.free[key]?.list ?? [];
    if (!r.missing) return;
    const used = this.used(k), next = free.filter((p) => p.kind === 'free' && !used.has(p.employee_id) && !o.no.includes(p.employee_id)).slice(0, r.missing);
    if (next.length) this.put(k, { picked: { ...o.picked, [key]: [...r.picked, ...next] } });
  }
  private look(ms: number) { clearTimeout(this.wait); this.wait = setTimeout(() => { void this.find(); }, ms); }
  private next(): { k: string; key: string } | null {
    const here = this.state.hotelId ? id(this.state.hotelId, this.state.date) : '';
    const all = Object.entries(this.state.orders).sort(([a], [b]) => Number(b === here) - Number(a === here));
    for (const [k, o] of all) if (o.going) for (const r of rows(o)) if (r.looking) return { k, key: r.key };
    // Nothing is waiting: look ahead for the jobs of this hotel, so the names are there at once when plus is pressed.
    const o = this.now(), shift = this.state.shiftId;
    if (!o?.going || o.sent || !shift || o.closed.includes(shift)) return null;
    const usual = new Set(this.hotel()?.lines.map((l) => l.job_role_id));
    const job = this.state.jobs.find((j) => (!usual.size || usual.has(j.id)) && !o.free[wantKey(j.id, shift)]);
    return job ? { k: here, key: wantKey(job.id, shift) } : null;
  }
  private async ask(o: SendOrder, key: string, n: number): Promise<FreePerson[]> {
    const [jobId, shiftId] = key.split('|') as [string, string], s = this.state.shifts.find((x) => x.id === shiftId)!;
    return freeFor(this.db, { hotelId: o.hotelId, jobId, count: n, dates: [o.date], start: s.start_time.slice(0, 5), end: s.end_time.slice(0, 5), shiftId, skillIds: [], check: [] },
      { first: new Set(o.first), avoid: this.used(id(o.hotelId, o.date), key), hotelShort: this.state.hotels?.find((h) => h.id === o.hotelId)?.short });
  }
  /** One job after the other, so nobody is picked twice. */
  private async find() {
    if (this.busy) return;
    this.busy = true;
    try {
      for (let t = this.next(); t; t = this.next()) {
        const o = this.state.orders[t.k]!, r = sendRow(o, t.key), n = Math.max(1, r.want - r.stay.length) + o.no.length;
        let list: FreePerson[] = [];
        try { list = await this.ask(o, t.key, n); } catch (e) { this.set({ error: said(e) }); }
        const now = this.state.orders[t.k];
        if (!now) continue;
        this.put(t.k, { free: { ...now.free, [t.key]: { asked: Math.max(n, list.filter((p) => p.kind === 'free').length), list } } });
        this.pick(t.k, t.key);
      }
    } finally { this.busy = false; }
  }
}

/* ---------- Words ---------- */

/** What the list says beside a hotel. Nothing before staff are sent; a number of places only when the office asked for more people than are going. */
export function hotelLine(h: ScheduleHotel, date: string, o?: SendOrder): { text: string; tone: 'todo' | 'wait' | 'ok' | 'none'; sent: boolean } {
  const i = dayOf(date), need = dayNeed(h, i), empty = dayEmpty(h, i, date), sent = dayOn(h, i);
  if (o?.touched) return { text: 'Not sent yet', tone: 'wait', sent };
  if (empty) return { text: `${need - empty - dayShort(h, i, date)} of ${need} going`, tone: 'todo', sent };
  return sent ? { text: `${dayGiven(h, i)} going`, tone: 'ok', sent } : { text: '', tone: 'none', sent };
}
/** The hotels of a day in two groups: staff are sent, and nothing planned. */
export function hotelGroups(s: SendState, find: string) {
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const list = (s.hotels ?? []).filter((h) => words.every((w) => `${h.name} ${h.short}`.toLowerCase().includes(w))).map((h) => ({ h, ...hotelLine(h, s.date, s.orders[id(h.id, s.date)]) }));
  return [{ title: 'Staff sent', rows: list.filter((x) => x.sent) }, { title: 'Unplanned', rows: list.filter((x) => !x.sent) }].filter((g) => g.rows.length);
}
/** What was chosen and not sent yet, one line for each shift: "Morning: 3 Steward, 2 Housekeeping". */
export function chosenLines(s: SendState, o: SendOrder): string[] {
  return s.shifts.map((x) => {
    const jobs = s.jobs.map((j) => ({ n: (o.picked[wantKey(j.id, x.id)] ?? []).length, name: j.name })).filter((j) => j.n);
    return jobs.length ? `${x.name}: ${jobs.map((j) => `${j.n} ${j.name}`).join(', ')}` : '';
  }).filter(Boolean);
}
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
export const sendTotal = (o: SendOrder) => wantsTotal(o.wants);
