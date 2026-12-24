// What is worth knowing on Today, for the website and the office app. The numbers come from the database
// (…_insights.sql); the words, the order and the one thing to press are here, so both say the same.
import type { SupabaseClient } from '@supabase/supabase-js';
import { DOC_LABELS, MONTHS_LONG, addDays, formatDate, type DocType } from '@workforce/validation';
import { check } from './check';

type Db = SupabaseClient;

type Person = { employee_id: string; full_name: string; phone: string; job_role: string };
export type InsightDay = { date: string; due: number; late: number; gone: number };
/** A part that is missing is not for this person's role. */
export type HomeInsights = {
  at: string; date: string;
  /** The 14 days before today, then today so far. Only shifts that have started count. */
  days: InsightDay[];
  late_hotels: { hotel_id: string; hotel_short: string; due: number; late: number; gone: number; rate: number }[];
  often: { count: number; people: (Person & { late: number; gone: number; last_on: string })[] };
  steady: { of: number; ids: string[] };
  short?: { missing: number; hotels: number; most: { hotel_id: string; hotel_short: string; missing: number; days: number; job_role: string }[]; free_tomorrow: number | null };
  idle?: { count: number; planned: number; pay_fils: number | null; people: (Person & { last_on: string | null; next_on: string | null })[] };
  papers?: { over: number; week: number; month: number; planned: number; people: (Person & { doc_type: DocType; expires_on: string; duties: number })[] };
  no_login?: { count: number; people: (Person & { email: string | null; next_on: string | null })[] };
  no_out?: { count: number; people: (Person & { duty_id: string; hotel_short: string; work_date: string; ends_at: string })[] };
  money?: { month: string; days: number; bill_fils: number; pay_fils: number; worked_minutes: number; ot_minutes: number };
};
export async function homeInsights(db: Db): Promise<HomeInsights> {
  return check(await db.rpc('home_insights')) as HomeInsights;
}

/* ---------- How today goes against usual ---------- */
export type DayRate = InsightDay & { latePct: number; gonePct: number; pct: number };
export type Trend = {
  days: DayRate[]; today: DayRate; usual: number | null;
  mood: 'better' | 'usual' | 'worse' | null;
  title: string; sub: string; hotels: string;
};
const part = (n: number, of: number) => (of ? Math.round((n / of) * 1000) / 10 : 0);
/** A day with fewer shifts than this says nothing about usual. */
const ENOUGH = 10;

export function attendanceTrend(x: HomeInsights): Trend {
  const days = x.days.map((d) => ({ ...d, latePct: part(d.late, d.due), gonePct: part(d.gone, d.due), pct: part(d.late + d.gone, d.due) }));
  const today = days[days.length - 1]!;
  const before = days.slice(0, -1).filter((d) => d.due >= ENOUGH);
  const due = before.reduce((a, d) => a + d.due, 0);
  const usual = before.length >= 5 ? part(before.reduce((a, d) => a + d.late + d.gone, 0), due) : null;
  // A small difference is the same as usual: at least 1 in 100 and a fifth more or less.
  const gap = usual === null || today.due < ENOUGH ? null : today.pct - usual;
  const mood = gap === null ? null : Math.abs(gap) < Math.max(1, usual! * 0.2) ? 'usual' : gap > 0 ? 'worse' : 'better';
  const title = mood === 'worse' ? 'More people late or missing than usual' : mood === 'better' ? 'Fewer people late or missing than usual'
    : mood === 'usual' ? 'Attendance is as usual' : 'Late or missing each day';
  const sub = today.due < ENOUGH ? 'Not enough shifts have started today to compare yet.'
    : `${today.pct}% late or missing today${usual === null ? '' : `, usually ${usual}%`}.`;
  return { days, today, usual, mood, title, sub, hotels: x.late_hotels.length ? `Most this week at ${join(x.late_hotels.map((h) => h.hotel_short))}.` : '' };
}

/* ---------- The cards ---------- */
export type InsightKey = 'short' | 'often' | 'idle' | 'no_out' | 'papers' | 'money' | 'no_login' | 'steady';
/** `call`: someone is needed. `care`: look at it soon. `info`: good to know. `good`: going well. `money`: only the owner and the accountant. */
export type InsightTone = 'call' | 'care' | 'info' | 'good' | 'money';
export type InsightWho = { key: string; employee_id: string; name: string; phone: string; sub: string; value: string };
export type InsightCard = {
  key: InsightKey; tone: InsightTone; big: string; title: string; note: string;
  /** Hotels with the most empty places. */
  bars: { id: string; label: string; n: number }[];
  who: InsightWho[]; whoTitle: string;
  /** The staff the button is about. */
  ids: string[];
  act: { kind: 'fill' | 'message' | 'duty' | 'planned_end' | 'invoices' | 'who'; label: string } | null;
  /** Words already written for a message; the office can change them before it sends. */
  message?: { title: string; body: string };
};

/** "A", "A and B", "A, B and C" */
const join = (names: string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
const count = (n: number) => n.toLocaleString('en-US');
const shortDate = (d: string) => formatDate(d).replace(/ \d{4}$/, '');
/** 152370189 -> "1.5 million", 1691190 -> "16,900". For a quick look; exact sums are on their own pages. */
export function roundAed(fils: number): string {
  const aed = Math.abs(fils) / 100;
  if (aed >= 995_000) return `${(aed / 1_000_000).toFixed(1)} million`;
  const step = aed >= 100_000 ? 10_000 : aed >= 1000 ? 100 : 1;
  return count(Math.round(aed / step) * step);
}

/** The most useful first. A part with nothing to say has no card. */
export function insightCards(x: HomeInsights): InsightCard[] {
  const out: InsightCard[] = [];
  const add = (c: Partial<InsightCard> & Pick<InsightCard, 'key' | 'tone' | 'big' | 'title'>) =>
    out.push({ note: '', bars: [], who: [], whoTitle: '', ids: [], act: null, ...c });
  const { short, idle, papers, no_login: noLogin, no_out: noOut, money, often, steady } = x;
  const tomorrow = addDays(x.date, 1);

  if (short && short.missing > 0) add({
    key: 'short', tone: 'call', big: count(short.missing), title: `empty ${short.missing === 1 ? 'place' : 'places'} in the next 7 days`,
    bars: short.most.slice(0, 3).map((h) => ({ id: h.hotel_id, label: h.hotel_short, n: h.missing })),
    note: short.free_tomorrow ? `${count(short.free_tomorrow)} ${short.free_tomorrow === 1 ? 'person is' : 'people are'} free tomorrow.` : '',
    act: short.free_tomorrow === null ? null : { kind: 'fill', label: 'Fill them' },
  });
  if (often.count > 0) add({
    key: 'often', tone: 'care', big: count(often.count), title: `${often.count === 1 ? 'person was' : 'people were'} late or missing 3 times or more in 2 weeks`,
    note: often.count > 3 ? `Most often ${join(often.people.slice(0, 3).map((p) => p.full_name))}.` : '',
    whoTitle: 'Late or missing 3 times or more in 2 weeks', ids: often.people.map((p) => p.employee_id),
    who: often.people.map((p) => ({ key: p.employee_id, employee_id: p.employee_id, name: p.full_name, phone: p.phone, sub: `${p.job_role}, last time ${shortDate(p.last_on)}`,
      value: [p.late ? `${p.late} late` : '', p.gone ? `${p.gone} missing` : ''].filter(Boolean).join(', ') })),
    act: idle ? { kind: 'message', label: 'Message them' } : { kind: 'who', label: 'See who' },
    message: { title: 'Please come on time', body: 'You were late or missing on several shifts in the last 2 weeks. Please be at the hotel 10 minutes before your shift starts. If something makes this hard, send the office a message so we can help.' },
  });
  if (idle && idle.count > 0) add({
    key: 'idle', tone: 'info', big: count(idle.count), title: `${idle.count === 1 ? 'person has' : 'people have'} had no work for 7 days`,
    note: [idle.pay_fils ? `About AED ${roundAed(idle.pay_fils)} in salaries.` : '', idle.planned === idle.count ? 'All are on the plan again.' : idle.planned ? `${count(idle.planned)} are on the plan again.` : ''].filter(Boolean).join(' '),
    whoTitle: 'No work in the last 7 days', ids: idle.people.map((p) => p.employee_id),
    who: idle.people.map((p) => ({ key: p.employee_id, employee_id: p.employee_id, name: p.full_name, phone: p.phone,
      sub: `${p.job_role}, ${p.last_on ? `last worked ${shortDate(p.last_on)}` : 'no work yet'}`, value: p.next_on ? `Next ${p.next_on === tomorrow ? 'tomorrow' : shortDate(p.next_on)}` : 'Nothing planned' })),
    act: short ? { kind: 'duty', label: 'Give them a duty' } : { kind: 'who', label: 'See who' },
  });
  if (noOut && noOut.count > 0) add({
    key: 'no_out', tone: 'care', big: count(noOut.count), title: `${noOut.count === 1 ? 'shift has' : 'shifts have'} no clock-out`,
    note: 'Their hours are missing from the salaries.', whoTitle: 'No clock-out', ids: noOut.people.map((p) => p.duty_id),
    who: noOut.people.map((p) => ({ key: p.duty_id, employee_id: p.employee_id, name: p.full_name, phone: p.phone, sub: `${p.job_role}, ${p.hotel_short}`, value: shortDate(p.work_date) })),
    act: { kind: 'planned_end', label: 'Use the planned end' },
  });
  const ending = papers ? papers.over + papers.week : 0;
  if (papers && papers.month + papers.over > 0) add({
    key: 'papers', tone: papers.over > 0 ? 'call' : 'care', big: count(ending || papers.month),
    title: ending ? `${ending === 1 ? 'person has' : 'people have'} papers that are over or end within 7 days` : `${papers.month === 1 ? 'person has' : 'people have'} papers that end within 30 days`,
    note: [papers.over ? `${count(papers.over)} already over, so they cannot work.` : '', ending && papers.month > papers.week ? `${count(papers.month)} end within 30 days.` : ''].filter(Boolean).join(' '),
    whoTitle: 'Papers that are over or end within 7 days', ids: papers.people.map((p) => p.employee_id),
    who: papers.people.map((p) => ({ key: p.employee_id, employee_id: p.employee_id, name: p.full_name, phone: p.phone, sub: DOC_LABELS[p.doc_type] ?? p.doc_type,
      value: p.expires_on < x.date ? `Over since ${shortDate(p.expires_on)}` : p.expires_on === x.date ? 'Ends today' : `Ends ${shortDate(p.expires_on)}` })),
    act: ending ? { kind: 'message', label: 'Ask for new ones' } : null,
    message: { title: 'Please send your new paper', body: 'One of your papers has run out or ends within 7 days. Open My documents, take a photo of the new one and send it. Without it we cannot give you shifts. If it is not renewed yet, send the office a message.' },
  });
  if (money && money.bill_fils > 0) add({
    key: 'money', tone: 'money', big: roundAed(money.bill_fils), title: `AED to bill hotels for ${MONTHS_LONG[Number(money.month.slice(5, 7)) - 1]} so far`,
    note: money.bill_fils >= money.pay_fils ? `Salaries so far are about AED ${roundAed(money.pay_fils)}. That leaves about AED ${roundAed(money.bill_fils - money.pay_fils)} before other costs.`
      : `Salaries so far are about AED ${roundAed(money.pay_fils)}, which is AED ${roundAed(money.pay_fils - money.bill_fils)} more.`,
    act: { kind: 'invoices', label: 'Open invoices' },
  });
  if (noLogin && noLogin.count > 0) add({
    key: 'no_login', tone: 'info', big: count(noLogin.count), title: `${noLogin.count === 1 ? 'person has' : 'people have'} never opened the staff app`,
    note: 'They do not see their duties there and get no alerts.', whoTitle: 'Never opened the staff app',
    who: noLogin.people.map((p) => ({ key: p.employee_id, employee_id: p.employee_id, name: p.full_name, phone: p.phone, sub: `${p.job_role}, ${p.email ?? 'no email on record'}`,
      value: p.next_on ? `Works ${p.next_on === x.date ? 'today' : p.next_on === tomorrow ? 'tomorrow' : shortDate(p.next_on)}` : 'No shift planned' })),
    act: { kind: 'who', label: 'See who' },
  });
  if (steady.ids.length > 0) add({
    key: 'steady', tone: 'good', big: count(steady.ids.length), title: `${steady.ids.length === 1 ? 'person was' : 'people were'} on time for every shift in 2 weeks`,
    note: `Out of ${count(steady.of)} with 8 shifts or more.`, ids: steady.ids,
    act: idle ? { kind: 'message', label: 'Thank them' } : null,
    message: { title: 'Thank you', body: 'You were on time for every shift in the last 2 weeks. The hotels notice it, and so do we. Thank you.' },
  });
  return out;
}

/** The day in one or two sentences, for the top of Today. */
export function insightLine(x: HomeInsights): string {
  const t = attendanceTrend(x);
  const a = t.mood === 'worse' ? 'More people are late or missing than usual.' : t.mood === 'better' ? 'Fewer people are late or missing than usual.' : t.mood === 'usual' ? 'Attendance is as usual.' : '';
  const most = x.short?.most.slice(0, 3) ?? [];
  const b = most.length ? `${join(most.map((h) => h.hotel_short))} ${most.length === 1 ? 'has' : 'have'} the most empty places this week.` : x.short ? 'Every place is filled for the next 7 days.' : '';
  return [a, b].filter(Boolean).join(' ');
}
