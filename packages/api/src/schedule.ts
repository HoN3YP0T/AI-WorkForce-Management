// The weekly schedule: on which days each hotel needs staff, and how many. A hotel can be different every week.
// The website and the office app draw the same ScheduleBoard and call the same steps.
import type { SupabaseClient } from '@supabase/supabase-js';
import { WEEKDAY_LONG, addDays, dubaiTime, dubaiToday, longDay, weekStart, type ShiftKind } from '@workforce/validation';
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

/** What the office asks for on a day: how many of each job in each shift. The key is `wantKey`. */
export type DayWants = Record<string, number>;
export const wantKey = (jobId: string, shiftId: string) => `${jobId}|${shiftId}`;
export function dayWants(h: ScheduleHotel, i: number): DayWants {
  const w: DayWants = {};
  for (const l of h.lines) if (l.needed[i]) { const k = wantKey(l.job_role_id, l.shift_template_id); w[k] = (w[k] ?? 0) + l.needed[i]!; }
  return w;
}
export const wantsTotal = (w: DayWants) => total(Object.values(w));
/** A shift that has begun today: who works in it is changed on the roster, not by asking for other numbers. */
export const shiftBegan = (date: string, s: { start_time: string }) => date === dubaiToday() && s.start_time.slice(0, 5) <= dubaiTime(new Date());
/** The nearest other day of this week with staff, else the last time. Only offered as a shortcut: a new day starts empty. */
export function likeBefore(h: ScheduleHotel, i: number): { name: string; wants: DayWants } | null {
  const near = [0, 1, 2, 3, 4, 5, 6].filter((j) => j !== i && dayNeed(h, j) > 0).sort((a, b) => Math.abs(a - i) - Math.abs(b - i) || a - b)[0];
  if (near !== undefined) return { name: WEEKDAY_LONG[near]!, wants: dayWants(h, near) };
  const last = h.lines.reduce<string | null>((m, l) => (l.last_day && (!m || l.last_day > m) ? l.last_day : m), null);
  if (!last) return null;
  const w: DayWants = {};
  for (const l of h.lines) if (l.last_day === last) { const k = wantKey(l.job_role_id, l.shift_template_id); w[k] = (w[k] ?? 0) + l.usual; }
  return { name: longDay(last), wants: w };
}
/** "3 Steward, 2 Housekeeping". With more than one shift: "Morning: 3 Steward. Evening: 2 Waiter". */
export function wantsText(w: DayWants, jobs: { id: string; name: string }[], shifts: { id: string; name: string }[]): string {
  const parts = shifts.flatMap((s) => {
    const mine = jobs.flatMap((j) => (w[wantKey(j.id, s.id)] ? [`${w[wantKey(j.id, s.id)]} ${j.name}`] : []));
    return mine.length ? [{ shift: s.name, text: mine.join(', ') }] : [];
  });
  return parts.length === 1 ? parts[0]!.text : parts.map((x) => `${x.shift}: ${x.text}`).join('. ');
}
/** People who are planned on these days for work that is not asked for any more. */
export const wouldLose = (h: ScheduleHotel, days: number[], w: DayWants) =>
  total(days.map((i) => (wantsTotal(w) ? 0 : h.extra[i]!) + total(h.lines.map((l) => (w[wantKey(l.job_role_id, l.shift_template_id)] ? 0 : l.given[i]!)))));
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

  /** Exactly these people on these days, and nobody else. Duties of work that is not asked for any more are taken back. */
  async setDays(hotelId: string, days: number[], wants: DayWants): Promise<boolean> {
    try {
      await this.running;
      const h = this.hotel(hotelId), lose = wouldLose(h, days, wants), items: ScheduleItem[] = [];
      for (const i of days.filter((x) => !this.over(x))) {
        for (const k of new Set([...Object.keys(wants), ...h.lines.map((l) => wantKey(l.job_role_id, l.shift_template_id))])) {
          const [job, shift] = k.split('|') as [string, string], date = this.date(i);
          const mine = h.lines.filter((l) => l.job_role_id === job && l.shift_template_id === shift);
          let more = (wants[k] ?? 0) - total(mine.map((l) => l.needed[i]!));
          if (!mine.length) { if (more > 0) items.push({ hotel_id: hotelId, job_role_id: job, shift_template_id: shift, date, needed: more }); continue; }
          // The same job can be in two places of the hotel: the first one takes more, the last one gives up first.
          if (more > 0) items.push({ post_id: mine[0]!.post_id, date, needed: Math.min(200, mine[0]!.needed[i]! + more) });
          else for (const l of [...mine].reverse()) { const less = Math.min(-more, l.needed[i]!); if (less > 0) { items.push({ post_id: l.post_id, date, needed: l.needed[i]! - less }); more += less; } }
        }
      }
      if (items.length) await setSchedule(this.db, items);
      const told = lose ? await cancelNotNeeded(this.db, hotelId, days.map(this.date)) : 0;
      await this.load();
      const now = this.hotel(hotelId), when = days.map((i) => (days.length > 1 ? WEEKDAY_LONG[i]! : longDay(this.date(i)))).join(', ');
      this.set({ error: null, done: { text: `${h.short}, ${when}: ${dayText(now, days[0]) || 'nobody needed'}.${told ? ` ${told} ${told === 1 ? 'duty is' : 'duties are'} cancelled and the staff are told.` : ''}` } });
      return true;
    } catch (e) { this.failed(e); return false; }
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
