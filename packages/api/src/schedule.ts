// The weekly schedule: on which days each hotel needs staff, and how many. A hotel can be different every week.
// The website and the office app draw the same ScheduleBoard and call the same steps.
import type { SupabaseClient } from '@supabase/supabase-js';
import { addDays, dubaiTime, dubaiToday, longDay, weekStart, type ShiftKind } from '@workforce/validation';
import { check, friendlyError } from './check';

/** One kind of work at a hotel. `needed` and `given` are Monday to Sunday. */
export type ScheduleLine = {
  post_id: string; department: string; area_note: string | null; job_role_id: string; job: string;
  shift_template_id: string; shift: string; kind: ShiftKind; start: string; end: string;
  needed: number[]; given: number[];
  /** The number of the last time, and the last day somebody was needed. */
  usual: number; last_day: string | null;
};
export type ScheduleHotel = {
  id: string; name: string; short: string;
  /** The same days every week. Otherwise only the days picked for that week. */
  fixed_week: boolean;
  /** People with a duty there that is not for one of the lines. */
  extra: number[];
  /** How many people of the day already know about their duty. */
  told: number[];
  lines: ScheduleLine[];
};
export type ScheduleItem = { date: string; needed: number } & ({ post_id: string } | { hotel_id: string; job_role_id: string; shift_template_id: string });
export type ScheduleState = {
  week: string; hotels: ScheduleHotel[] | null; saving: boolean; error: string | null;
  /** What was just done, and the way back when there is one. */
  done: { text: string; undo?: () => void } | null;
};

export async function weekSchedule(db: SupabaseClient, week: string): Promise<ScheduleHotel[]> {
  return (check(await db.rpc('week_schedule', { p_week: week })) as { hotels: ScheduleHotel[] }).hotels;
}
export async function setSchedule(db: SupabaseClient, items: ScheduleItem[]): Promise<number> {
  return check(await db.rpc('set_schedule', { p_items: items })) as number;
}
/** Hotels without a fixed week and with nothing picked yet get the days and numbers of the week before. */
export async function copySchedule(db: SupabaseClient, week: string): Promise<{ hotels: number; places: number }> {
  return check(await db.rpc('copy_schedule', { p_week: week })) as { hotels: number; places: number };
}
export async function setFixedWeek(db: SupabaseClient, hotelId: string, fixed: boolean, week: string): Promise<void> {
  check(await db.rpc('set_fixed_week', { p_hotel: hotelId, p_fixed: fixed, p_week: week }));
}
/** Takes back the duties of days that no place needs any more. Returns how many people were told. */
export async function cancelNotNeeded(db: SupabaseClient, hotelId: string, dates: string[]): Promise<number> {
  return check(await db.rpc('cancel_not_needed', { p_hotel: hotelId, p_dates: dates })) as number;
}
/** A hotel asked for this many more people: the places appear on the schedule, so what is not filled stays in view. */
export async function askForStaff(db: SupabaseClient, p: { hotelId: string; jobId: string; shiftId: string; dates: string[]; count: number }): Promise<void> {
  check(await db.rpc('ask_for_staff', { p_hotel: p.hotelId, p_job: p.jobId, p_shift: p.shiftId, p_dates: p.dates, p_count: p.count }));
}

/* ---------- Counting ---------- */

const total = (a: number[]) => a.reduce((x, y) => x + y, 0);
export const dayNeed = (h: ScheduleHotel, i: number) => total(h.lines.map((l) => l.needed[i]!));
export const dayGiven = (h: ScheduleHotel, i: number) => h.extra[i]! + total(h.lines.map((l) => l.given[i]!));
/** Nobody can be found any more: the day is over, or the shift has started. */
export const lineOver = (l: ScheduleLine, date: string) => date < dubaiToday() || (date === dubaiToday() && l.start <= dubaiTime(new Date()));
/** Places with nobody yet that can still be filled. */
export const dayEmpty = (h: ScheduleHotel, i: number, date: string) => total(h.lines.map((l) => (lineOver(l, date) ? 0 : Math.max(0, l.needed[i]! - l.given[i]!))));
/** Places that stayed empty in shifts that have started. */
export const dayShort = (h: ScheduleHotel, i: number, date: string) => total(h.lines.map((l) => (lineOver(l, date) ? Math.max(0, l.needed[i]! - l.given[i]!) : 0)));
/** The hotel is on for this day: it needs people, or somebody is going there. */
export const dayOn = (h: ScheduleHotel, i: number) => dayNeed(h, i) > 0 || dayGiven(h, i) > 0;
export const weekOn = (h: ScheduleHotel) => [0, 1, 2, 3, 4, 5, 6].some((i) => dayOn(h, i));
/** People still planned for a line that needs nobody that day. */
export const dayLeftOver = (h: ScheduleHotel, i: number) => total(h.lines.map((l) => (l.needed[i] ? 0 : l.given[i]!))) + (dayNeed(h, i) ? 0 : h.extra[i]!);

/** The numbers a day gets with one press: like the nearest picked day of the week, else like the last time. Null when the hotel never had anything. */
export function usualDay(h: ScheduleHotel, i: number): number[] | null {
  const near = [0, 1, 2, 3, 4, 5, 6].filter((j) => j !== i && dayNeed(h, j) > 0).sort((a, b) => Math.abs(a - i) - Math.abs(b - i) || a - b)[0];
  if (near !== undefined) return h.lines.map((l) => l.needed[near]!);
  if (!h.lines.length) return null;
  const last = h.lines.reduce<string | null>((m, l) => (l.last_day && (!m || l.last_day > m) ? l.last_day : m), null);
  return h.lines.map((l) => (l.last_day === last ? l.usual : 0));
}
/** "7 Waiter, 3 Steward" for a day, or for the fullest day of the week. */
export function dayText(h: ScheduleHotel, i?: number): string {
  const at = i ?? [0, 1, 2, 3, 4, 5, 6].reduce((best, j) => (dayNeed(h, j) > dayNeed(h, best) ? j : best), 0);
  const by = new Map<string, number>();
  for (const l of h.lines) if (l.needed[at]) by.set(l.job, (by.get(l.job) ?? 0) + l.needed[at]!);
  return [...by].map(([job, n]) => `${n} ${job}`).join(', ');
}

/* ---------- The board ---------- */

export class ScheduleBoard {
  private state: ScheduleState;
  private listeners = new Set<() => void>();
  private waiting = new Map<string, ScheduleItem>();
  private running: Promise<void> | null = null;
  private turn = 0;
  private hide: ReturnType<typeof setTimeout> | undefined;
  constructor(private db: SupabaseClient, week = weekStart(dubaiToday())) { this.state = { week, hotels: null, saving: false, error: null, done: null }; }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  get = () => this.state;
  private set(s: Partial<ScheduleState>) {
    this.state = { ...this.state, ...s };
    // What was done leaves the screen by itself; an error stays until it is closed.
    if (s.done) { clearTimeout(this.hide); this.hide = setTimeout(() => this.set({ done: null }), 9000); }
    this.listeners.forEach((f) => f());
  }
  private hotel = (id: string) => this.state.hotels!.find((h) => h.id === id)!;
  date = (i: number) => addDays(this.state.week, i);
  /** A day that is over cannot be changed. */
  over = (i: number) => this.date(i) < dubaiToday();
  close = () => this.set({ done: null, error: null });
  private failed = (e: unknown) => this.set({ error: friendlyError(e instanceof Error ? e.message : String(e)), done: null });

  async open(week: string) {
    if (week !== this.state.week) this.set({ week, hotels: null, done: null, error: null });
    await this.load();
  }
  private async load() {
    const mine = ++this.turn;
    try {
      let hotels: ScheduleHotel[];
      // Something changed while it was loading: load again, so the change is not lost from the screen.
      do { await this.running; hotels = await weekSchedule(this.db, this.state.week); } while (this.running && mine === this.turn);
      if (mine === this.turn) this.set({ hotels });
    } catch (e) { if (mine === this.turn) this.failed(e); }
  }

  /** Shows the change at once and saves behind it. Quick presses are saved together. */
  private change(hotelId: string, list: { post_id: string; i: number; needed: number }[]) {
    this.set({
      error: null, hotels: this.state.hotels!.map((h) => (h.id !== hotelId ? h : { ...h, lines: h.lines.map((l) => {
        const mine = list.filter((x) => x.post_id === l.post_id);
        return mine.length ? { ...l, needed: l.needed.map((n, i) => mine.find((x) => x.i === i)?.needed ?? n) } : l;
      }) })),
    });
    for (const x of list) this.waiting.set(`${x.post_id}|${this.date(x.i)}`, { post_id: x.post_id, date: this.date(x.i), needed: x.needed });
    this.running ??= this.save();
  }
  private async save() {
    this.set({ saving: true });
    try {
      while (this.waiting.size) {
        const items = [...this.waiting.values()];
        this.waiting.clear();
        await setSchedule(this.db, items);
      }
    } catch (e) {
      this.waiting.clear();
      this.failed(e);
      this.running = null;
      await this.load();
    }
    this.running = null;
    this.set({ saving: false });
  }

  setNeed(hotelId: string, postId: string, i: number, needed: number) {
    if (this.over(i)) return;
    this.change(hotelId, [{ post_id: postId, i, needed: Math.max(0, Math.min(200, Math.round(needed))) }]);
  }

  /** Turns a day on with the usual numbers. False when the hotel never had anybody: then the office first says who is needed. */
  turnOn(hotelId: string, i: number): boolean {
    const h = this.hotel(hotelId), usual = usualDay(h, i);
    if (!usual || !total(usual)) return false;
    this.change(hotelId, h.lines.flatMap((l, k) => (usual[k] !== l.needed[i] ? [{ post_id: l.post_id, i, needed: usual[k]! }] : [])));
    this.set({ done: { text: `${h.short} needs ${dayNeed(this.hotel(hotelId), i)} ${dayNeed(this.hotel(hotelId), i) === 1 ? 'person' : 'people'} on ${longDay(this.date(i))}.` } });
    return true;
  }
  /** Nobody is needed that day. People who are already planned lose the duty and are told. */
  async turnOff(hotelId: string, i: number) {
    const h = this.hotel(hotelId), date = this.date(i), had = dayGiven(h, i) > 0;
    const before = h.lines.map((l) => ({ post_id: l.post_id, i, needed: l.needed[i]! })).filter((x) => x.needed > 0);
    if (before.length) this.change(hotelId, before.map((x) => ({ ...x, needed: 0 })));
    const text = `${h.short} needs nobody on ${longDay(date)}.`;
    if (!had) return this.set({ done: { text, undo: () => { this.change(hotelId, before); this.set({ done: null }); } } });
    await this.takeBack(hotelId, i, text);
  }
  /** Cancels the duties of a day that no line needs. */
  async takeBack(hotelId: string, i: number, text = '') {
    const had = dayLeftOver(this.hotel(hotelId), i);
    try {
      await this.running;
      const told = await cancelNotNeeded(this.db, hotelId, [this.date(i)]);
      await this.load();
      const stay = dayLeftOver(this.hotel(hotelId), i);
      this.set({ done: { text: [text, told ? `${told} ${told === 1 ? 'duty is' : 'duties are'} cancelled and the staff are told.` : had > stay ? 'The shifts that were not sent yet are removed.' : '',
        stay ? `${stay} ${stay === 1 ? 'person has' : 'people have'} already started and stay.` : ''].filter(Boolean).join(' ') } });
    } catch (e) { this.failed(e); }
  }

  /** More people of a job and shift, on several days at once. */
  async add(hotelId: string, p: { jobId: string; shiftId: string; count: number; days: number[] }) {
    const line = this.hotel(hotelId).lines.find((l) => l.job_role_id === p.jobId && l.shift_template_id === p.shiftId);
    try {
      await this.running;
      await setSchedule(this.db, p.days.map((i) => ({ hotel_id: hotelId, job_role_id: p.jobId, shift_template_id: p.shiftId, date: this.date(i), needed: Math.min(200, (line?.needed[i] ?? 0) + p.count) })));
      await this.load();
      return true;
    } catch (e) { this.failed(e); return false; }
  }

  async copyLast() {
    try {
      await this.running;
      const r = await copySchedule(this.db, this.state.week);
      await this.load();
      this.set({ done: { text: r.hotels ? `Copied last week’s days for ${r.hotels} ${r.hotels === 1 ? 'hotel' : 'hotels'}: ${r.places.toLocaleString('en-US')} places. Change what is different this week.`
        : 'Nothing to copy. Every hotel that had days last week already has days this week.' } });
    } catch (e) { this.failed(e); }
  }

  /** On: the week on the screen repeats. Off: only picked days count. */
  async setFixed(hotelId: string, fixed: boolean) {
    const h = this.hotel(hotelId);
    try {
      await this.running;
      await setFixedWeek(this.db, hotelId, fixed, this.state.week);
      await this.load();
      this.set({ done: { text: fixed ? `${h.name} now has these days every week.` : `${h.name} no longer repeats. After this week it needs staff only on the days you pick.` } });
    } catch (e) { this.failed(e); }
  }

  /** Empty places from today on, over the days of this week. */
  toFind = () => total([0, 1, 2, 3, 4, 5, 6].map((i) => total((this.state.hotels ?? []).map((h) => dayEmpty(h, i, this.date(i))))));
  /** The first day of this week that is not over, and how many are left: what "Find people" looks at. */
  span = () => { const from = [this.state.week, dubaiToday()].sort()[1]!; return { from, days: Math.max(1, 7 - Math.round((Date.parse(from) - Date.parse(this.state.week)) / 86_400_000)) }; };
}
