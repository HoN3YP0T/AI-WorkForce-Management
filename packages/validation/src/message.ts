// Reads a hotel's message ("need 6 waiters tomorrow 6pm to 2am") into requests the office can check and send.
// Plain rules, no outside service: the same message always gives the same answer, and it works without internet.
// What was guessed is said in `check`, so nothing is sent on a guess the office has not seen.
import { MONTHS_LONG, WEEKDAY_LONG, addDays, isoWeekday, weekStart } from './dates';

export type ReadHotel = { id: string; name: string; short_name: string; contact_name?: string | null; contact_phone?: string | null };
export type ReadJob = { id: string; name: string };
export type ReadShift = { id: string; name: string; kind: string; start_time: string; end_time: string; hotel_id: string | null };
export type ReadSkill = { id: string; name: string; kind: string };
export type ReadContext = { today: string; hotels: ReadHotel[]; jobs: ReadJob[]; shifts: ReadShift[]; skills?: ReadSkill[] };
export type HotelRequest = {
  hotelId: string | null; jobId: string | null; count: number; dates: string[];
  /** Clock times, "18:00". */
  start: string; end: string; shiftId: string | null; skillIds: string[];
  /** What was not clear in the message, in words for the office. */
  check: string[];
};
export type ReadMessage = {
  requests: HotelRequest[];
  /** Things the message asks for that the program cannot check, such as "female". */
  notes: string[];
  /** The message may take people away instead of asking for them. */
  cancels: boolean;
};

type Span = { s: number; e: number };
type DayMark = Span & { dates: string[]; weak?: boolean };
type Clock = { min: number; fixed: boolean };
type TimeMark = Span & { from?: Clock; to?: Clock; kind?: 'morning' | 'evening' | 'night'; hours?: number };
type Item = Span & { jobId: string | null; count: number; unsure?: string };

const MASK = '\u0001';
const hide = (t: string, x: Span) => t.slice(0, x.s) + MASK.repeat(x.e - x.s) + t.slice(x.e);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const two = (n: number) => String(n).padStart(2, '0');
const clock = (min: number) => `${two(Math.floor((((min % 1440) + 1440) % 1440) / 60))}:${two((((min % 1440) + 1440) % 1440) % 60)}`;
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const length = (from: number, to: number) => (to - from + 1440) % 1440;

/* ---------- Words ---------- */

const NUMBERS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, 'a couple': 2, couple: 2, 'half a dozen': 6, dozen: 12, 'a dozen': 12,
  // Hindi and Urdu, as people type them
  ek: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, panch: 5, paanch: 5, che: 6, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10, dus: 10,
};
const NUM = `\\d{1,3}|${Object.keys(NUMBERS).sort((a, b) => b.length - a.length).join('|')}`;
const amount = (s: string) => NUMBERS[s.trim()] ?? Number(s);

/** What hotels call each job. The first part finds the job in the company's own list. */
const JOBS: [RegExp, string][] = [
  [/waiter|waitress|server|f&b|food/i, 'waiters?(?:\\s*\\/\\s*waitress(?:es)?)?|waitress(?:es)?|waitstaff|wtrs?|servers?|f\\s*(?:&|and)\\s*b(?:\\s+(?:staff|service|associates?))?|(?:banquet|service)\\s+staff|commis(?:\\s+waiters?)?'],
  [/steward|dish/i, '(?:kitchen\\s+)?stewards?|stewarding|dish\\s*-?wash(?:ers?|ing)|kitchen\\s+helpers?'],
  [/house\s*keep|room attendant|clean/i, 'house\\s*-?keep(?:ing|ers?)(?:\\s+(?:staff|attendants?))?|h\\s*\\/?\\s*k|hskp|room\\s+attendants?|room\\s*boys?|maids?|cleaners?|(?:public\\s+area|pa)\\s+attendants?'],
  [/front|reception/i, 'front\\s*-?(?:desk|office)(?:\\s+(?:agents?|staff))?|receptionists?|reception(?:\\s+staff)?|guest\\s+service\\s+agents?|gsas?'],
  [/driver/i, 'drivers?|chauffeurs?'],
  [/supervisor|leader/i, 'supervisors?|team\\s+leaders?|captains?'],
];
function jobWords(jobs: ReadJob[]): { re: string; id: string }[] {
  return jobs.map((j) => {
    const own = `${esc(j.name.toLowerCase())}s?`;
    const other = JOBS.find(([is]) => is.test(j.name));
    return { id: j.id, re: other ? `${own}|${other[1]}` : own };
  });
}

const FILL = '(?:[ \\t]|x|nos?\\.?|pax|pcs|more|extra|additional|(?:fe)?males?|ladies|lady|gents|experienced|trained|good|smart|casuals?|temp(?:orary)?|part[ -]time|full[ -]time|staff|people|persons?|guys|boys|girls|helpers?|members|for|as|of|the|your|arabic|english|russian|hindi|speaking|[-/*.])';
const PEOPLE = '(?:people|persons?|staffs?|staff\\s+members?|pax|guys|boys|girls|workers?|helpers?|manpower|members|log|bande|banda)';

/* ---------- Tidy up, and one part for each sender ---------- */

function tidy(text: string): string {
  let t = text.normalize('NFKC').toLowerCase()
    .replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[*_~`\u200e\u200f\u202a-\u202e]/g, '').replace(/\r/g, '').replace(/[\u00a0\t]/g, ' ')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/\b([ap])\.\s?m\b\.?/g, '$1m');
  // Hindi hours: "shaam 6 baje se raat 2 baje tak" is "6pm to 2am"
  const near = '(?=\\s*(?:baje|bje|se\\b|tak\\b|to\\b|-))';
  t = t.replace(new RegExp(`\\b(subah|subha|savere)\\s+(\\d{1,2}(?:[:.]\\d{2})?)${near}`, 'g'), '$2am')
    .replace(new RegExp(`\\b(shaam|sham|shyam)\\s+(\\d{1,2}(?:[:.]\\d{2})?)${near}`, 'g'), '$2pm')
    .replace(new RegExp(`\\b(dopahar|dopeher)\\s+(\\d{1,2}(?:[:.]\\d{2})?)${near}`, 'g'), '$2pm')
    .replace(new RegExp(`\\b(raat|rat)\\s+(\\d{1,2})((?:[:.]\\d{2})?)${near}`, 'g'), (_, __, h: string, m: string) => `${h}${m}${Number(h) >= 6 && Number(h) < 12 ? 'pm' : 'am'}`)
    .replace(/(\d(?:am|pm)?)\s*(?:baje|bje)\b/g, '$1 ')
    .replace(/(\d(?:am|pm)?)\s+se\s+(?=\d)/g, '$1 to ')
    .replace(/\btak\b/g, '   ')
    // "morning 8 to evening 5"
    .replace(/\bmorning\s+(\d{1,2}(?:[:.]\d{2})?)(?=\s*(?:to|-|till|until)\s*(?:\d|evening|afternoon|night))/g, '$1am')
    .replace(/\b(?:evening|afternoon)\s+(\d{1,2}(?:[:.]\d{2})?)(?=\s*(?:to|-|till|until)\s*(?:\d|night|morning))/g, '$1pm')
    .replace(/(\bto|-|\btill|\buntil)\s*(?:evening|afternoon)\s+(\d{1,2}(?:[:.]\d{2})?)\b(?!\s*[ap]m)/g, '$1 $2pm')
    .replace(/(\bto|-|\btill|\buntil)\s*(?:morning)\s+(\d{1,2}(?:[:.]\d{2})?)\b(?!\s*[ap]m)/g, '$1 $2am')
    .replace(/(\bto|-|\btill|\buntil)\s*night\s+(\d{1,2})((?:[:.]\d{2})?)\b(?!\s*[ap]m)/g, (_, w: string, h: string, m: string) => `${w} ${h}${m}${Number(h) >= 6 && Number(h) < 12 ? 'pm' : 'am'}`);
  return t;
}

const HEAD = /^\[?(?:\d{1,2}[:.]\d{2}(?:[:.]\d{2})?\s*(?:am|pm)?,\s*\d{1,2}[/.]\d{1,2}[/.]\d{2,4}|\d{1,2}[/.]\d{1,2}[/.]\d{2,4},?\s*\d{1,2}[:.]\d{2}(?:[:.]\d{2})?\s*(?:am|pm)?)\]?\s*(?:-\s*)?([^:\n]{1,60}):[ ]*/gm;
/** Copied WhatsApp messages start with the time and the sender. What one sender wrote belongs together. */
function bySender(text: string): { who: string; text: string }[] {
  const heads = [...text.matchAll(HEAD)];
  if (!heads.length) return [{ who: '', text }];
  const out: { who: string; text: string }[] = [];
  const before = text.slice(0, heads[0]!.index).trim();
  if (before) out.push({ who: '', text: before });
  heads.forEach((h, i) => {
    const body = text.slice(h.index + h[0].length, heads[i + 1]?.index ?? text.length);
    const who = h[1]!.trim();
    const same = out.find((x) => x.who === who);
    if (same) same.text += `\n${body}`; else out.push({ who, text: body });
  });
  return out;
}

/* ---------- Hotels ---------- */

const PLAIN = new Set(['hotel', 'hotels', 'resort', 'resorts', 'suites', 'suite', 'residences', 'residence', 'the', 'and', 'by', 'at', 'of', 'dubai', 'grand', 'old', 'new', 'park', 'view', 'star', 'gate', 'house', 'market', 'square',
  'tree', 'beach', 'sky', 'point', 'court', 'row', 'mile', 'lane', 'garden', 'spice', 'north', 'south', 'east', 'west', 'upper', 'lower', 'tower', 'towers', 'white', 'red', 'nine', 'bay', 'gulf', 'silver', 'pearl', 'lights', 'sunset', 'palm', 'city']);

/** Letters that differ between two words; stops counting above 2. */
function apart(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 3;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}
const alike = (a: string, b: string) => a === b || apart(a, b) <= (b.length >= 8 ? 2 : b.length >= 5 ? 1 : 0);
const wordsOf = (t: string) => [...t.matchAll(/[a-z0-9']+/g)].map((m) => ({ w: m[0], s: m.index, e: m.index + m[0].length }));

type HotelMark = Span & { ids: string[] };
function findHotels(text: string, hotels: ReadHotel[]): HotelMark[] {
  const words = wordsOf(text);
  const found: (HotelMark & { size: number; off: number })[] = [];
  const own = new Map<string, Set<string>>();
  for (const h of hotels) {
    const names = [h.name.toLowerCase(), h.short_name.toLowerCase()].map((n) => wordsOf(n).map((x) => x.w));
    for (const n of names) {
      for (let i = 0; i + n.length <= words.length; i++) {
        const part = words.slice(i, i + n.length);
        if (!part.every((x, k) => alike(x.w, n[k]!))) continue;
        const off = part.reduce((a, x, k) => a + apart(x.w, n[k]!), 0);
        found.push({ s: part[0]!.s, e: part[part.length - 1]!.e, ids: [h.id], size: n.length, off });
      }
    }
    for (const w of new Set(names.flat())) if (w.length >= 4 && !/^(hotels?|resorts?|suites?|residences?)$/.test(w)) own.set(w, (own.get(w) ?? new Set()).add(h.id));
  }
  // One word of a name is enough when it is not an everyday word, or when "hotel" stands next to it.
  words.forEach((x, i) => {
    const next = words[i + 1]?.w ?? '';
    for (const [w, ids] of own) {
      if (!alike(x.w, w) || (PLAIN.has(w) && !/^(hotel|resort|suites|residences)$/.test(next))) continue;
      found.push({ s: x.s, e: x.e, ids: [...ids], size: 0, off: apart(x.w, w) });
    }
  });
  found.sort((a, b) => b.size - a.size || a.off - b.off || a.s - b.s);
  const out: HotelMark[] = [];
  for (const f of found) {
    const clash = out.find((o) => f.s < o.e && o.s < f.e);
    if (!clash) out.push({ s: f.s, e: f.e, ids: f.ids });
  }
  return out.sort((a, b) => a.s - b.s);
}
function hotelOfSender(who: string, hotels: ReadHotel[]): string[] {
  if (!who) return [];
  const digits = who.replace(/\D/g, '');
  if (digits.length >= 8) return hotels.filter((h) => { const p = (h.contact_phone ?? '').replace(/\D/g, ''); return p.length >= 8 && (p.endsWith(digits.slice(-8)) || digits.endsWith(p.slice(-8))); }).map((h) => h.id);
  const byName = findHotels(who, hotels)[0]?.ids;
  if (byName) return byName;
  return hotels.filter((h) => { const c = (h.contact_name ?? '').toLowerCase().replace(/\b(mr|ms|mrs|dr)\b\.?|\(.*\)/g, '').trim(); return c.length >= 3 && new RegExp(`\\b${esc(c)}\\b`).test(who); }).map((h) => h.id);
}

/* ---------- Days ---------- */

const MON = MONTHS_LONG.map((m) => m.toLowerCase());
const MONTH = `(${MON.map((m) => `${m.slice(0, 3)}(?:${m.slice(3)}|t)?`).join('|')})\\b\\.?`;
const monthNo = (s: string) => MON.findIndex((m) => m.startsWith(s.slice(0, 3)));
const WD = WEEKDAY_LONG.map((d) => d.toLowerCase());
const WEEKDAY = '(mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?s?\\b';
const weekdayNo = (s: string) => WD.findIndex((d) => d.startsWith(s.slice(0, 3))) + 1;
const TO = '(?:-|to|till|til|until|thru|through|se)';
const ORD = '(?:st|nd|rd|th)';

function findDays(text: string, today: string): DayMark[] {
  const marks: DayMark[] = [];
  let t = text;
  const year = Number(today.slice(0, 4));
  /** A day and month without a year is the next one to come. */
  const day = (d: number, m: number, y?: number): string | null => {
    if (m < 0 || m > 11 || d < 1 || d > 31) return null;
    const at = (yy: number) => { const x = new Date(Date.UTC(yy, m, d)); return x.getUTCMonth() === m ? x.toISOString().slice(0, 10) : null; };
    if (y) return at(y < 100 ? 2000 + y : y);
    const now = at(year);
    return now && now < today ? at(year + 1) : now;
  };
  const span = (a: string | null, b: string | null): string[] => {
    if (!a || !b || b < a) return a ? [a] : [];
    const out = [a];
    while (out[out.length - 1]! < b && out.length < 31) out.push(addDays(out[out.length - 1]!, 1));
    return out;
  };
  const take = (re: RegExp, get: (m: RegExpMatchArray) => (string | null)[], weak = false) => {
    for (const m of [...t.matchAll(re)]) {
      const dates = get(m).filter((x): x is string => !!x);
      if (!dates.length) continue;
      const at = { s: m.index!, e: m.index! + m[0].length };
      marks.push({ ...at, dates, weak });
      t = hide(t, at);
    }
  };
  const g = (s: string) => new RegExp(s, 'g');
  /** "27th": this month, or the next one when it has passed. */
  const alone = (d: number) => { const m = Number(today.slice(5, 7)) - 1; const a = day(d, m, year); return a && a >= today ? a : day(d, (m + 1) % 12, m === 11 ? year + 1 : year); };
  const weekday = (n: number, from = today) => addDays(from, (n - isoWeekday(from) + 7) % 7);
  const monday = addDays(weekStart(today), 7);

  take(g(`\\b(\\d{1,2})${ORD}?\\s*(?:${MONTH})?\\s*${TO}\\s*(\\d{1,2})${ORD}?\\s*(?:of\\s+)?${MONTH}(?:\\s*,?\\s*(20\\d\\d))?`), (m) => { const b = day(+m[3]!, monthNo(m[4]!), m[5] ? +m[5] : undefined); const a = day(+m[1]!, monthNo(m[2] ?? m[4]!), m[5] ? +m[5] : undefined); return span(a, b); });
  take(g(`\\b${MONTH}\\s*(\\d{1,2})${ORD}?\\s*${TO}\\s*(\\d{1,2})${ORD}?\\b(?!\\s*(?:am|pm|:))`), (m) => span(day(+m[2]!, monthNo(m[1]!)), day(+m[3]!, monthNo(m[1]!))));
  take(g(`\\b(\\d{1,2})[/.](\\d{1,2})(?:[/.](\\d{2,4}))?\\s*${TO}\\s*(\\d{1,2})[/.](\\d{1,2})(?:[/.](\\d{2,4}))?\\b(?!\\s*(?:am|pm))`), (m) => (+m[2]! > 12 || +m[5]! > 12 ? [] : span(day(+m[1]!, +m[2]! - 1, m[3] ? +m[3] : undefined), day(+m[4]!, +m[5]! - 1, m[6] ? +m[6] : undefined))));
  take(g(`\\b((?:\\d{1,2}${ORD}?\\s*(?:,|&|\\+|and)\\s*)+)(\\d{1,2})${ORD}?\\s*(?:of\\s+)?${MONTH}`), (m) => [...m[1]!.matchAll(/\d{1,2}/g)].map((x) => day(+x[0], monthNo(m[3]!))).concat(day(+m[2]!, monthNo(m[3]!))));
  take(g(`\\b(\\d{1,2})${ORD}?\\s*(?:of\\s+)?${MONTH}(?:\\s*,?\\s*(20\\d\\d))?`), (m) => [day(+m[1]!, monthNo(m[2]!), m[3] ? +m[3] : undefined)]);
  take(g(`\\b${MONTH}\\s*(\\d{1,2})${ORD}?\\b(?!\\s*(?:am|pm|:))(?:\\s*,?\\s*(20\\d\\d))?`), (m) => [day(+m[2]!, monthNo(m[1]!), m[3] ? +m[3] : undefined)]);
  take(/\b(20\d\d)-(\d\d)-(\d\d)\b/g, (m) => [day(+m[3]!, +m[2]! - 1, +m[1]!)]);
  take(/\b(\d{1,2})[/.-](\d{1,2})[/.-](20\d\d|\d\d)\b/g, (m) => [day(+m[1]!, +m[2]! - 1, +m[3]!)]);
  take(/(?<![\d/])(\d{1,2})\/(\d{1,2})\b(?!\s*(?:am|pm)|\/|\d)/g, (m) => [day(+m[1]!, +m[2]! - 1)]);
  take(g(`\\b(\\d{1,2})${ORD}\\s*${TO}\\s*(\\d{1,2})${ORD}\\b`), (m) => { const a = alone(+m[1]!); const b = alone(+m[2]!); return span(a, b); });
  take(g(`\\b(\\d{1,2})${ORD}\\b`), (m) => [alone(+m[1]!)]);
  take(/\b(?:nye|new year'?s?\s+(?:eve|party|night|gala|dinner|event))\b/g, () => [day(31, 11)]);
  take(/\b(?:christmas|xmas)\s+eve\b/g, () => [day(24, 11)]);
  take(/\b(?:christmas|xmas)\b/g, () => [day(25, 11)], true);
  take(/\bnew year'?s? day\b/g, () => [day(1, 0)]);
  take(g(`\\bnext\\s+week\\s+${WEEKDAY}|\\b${WEEKDAY}\\s+next\\s+week\\b`), (m) => [addDays(monday, weekdayNo((m[1] ?? m[2])!) - 1)]);
  take(g(`\\b${WEEKDAY}\\s*${TO}\\s*${WEEKDAY}`), (m) => { const a = weekday(weekdayNo(m[1]!)); return span(a, weekday(weekdayNo(m[2]!), a)); });
  take(g(`\\b(?:(next|this|coming)\\s+)?${WEEKDAY}`), (m) => { const d = weekday(weekdayNo(m[2]!)); return [m[1] === 'next' && d === today ? addDays(d, 7) : d]; });
  take(/\b(?:day after (?:tomorrow|tmrw?|tom)|parson?|parso)\b/g, () => [addDays(today, 2)]);
  take(/\b(?:tomorrow|tomorow|tommorow|tommorrow|tmrw|tmr|tmw|tomo|2moro|2morrow|kal)\b/g, () => [addDays(today, 1)]);
  take(/\b(?:today|tonight|tonite|2day|aaj|aj)\b/g, () => [today]);
  take(/\b(?:this\s+|the\s+|coming\s+)?weekend\b/g, () => { const s = isoWeekday(today) === 7 ? today : weekday(6); return isoWeekday(s) === 7 ? [s] : [s, addDays(s, 1)]; });
  take(/\bnext\s+week\b/g, () => span(monday, addDays(monday, 6)));
  take(/\b(?:this|whole|all|full)\s+week\b/g, () => span(addDays(today, 1), addDays(monday, -1) > today ? addDays(monday, -1) : addDays(today, 7)));
  // "for 3 days" makes the day before it longer; on its own it starts tomorrow.
  for (const m of [...t.matchAll(/\b(?:for\s+|next\s+|coming\s+)*(\d{1,2}|two|three|four|five|six|seven|do|teen|char|panch)\s+(?:more\s+)?(?:days?|nights?|din)\b/g)]) {
    const n = Math.min(14, amount(m[1]!));
    const at = { s: m.index, e: m.index + m[0].length };
    const start = marks.filter((x) => x.dates.length === 1).sort((a, b) => Math.abs(a.s - at.s) - Math.abs(b.s - at.s))[0];
    if (start) start.dates = span(start.dates[0]!, addDays(start.dates[0]!, n - 1)); else marks.push({ ...at, dates: span(addDays(today, 1), addDays(today, n)) });
    t = hide(t, at);
  }
  take(/\b(?:urgent(?:ly)?|asap|right now|now|immediate(?:ly)?|abhi)\b/g, () => [today], true);
  marks.sort((a, b) => a.s - b.s);
  // "Saturday & Sunday" is one answer, not two.
  const out: DayMark[] = [];
  for (const m of marks) {
    const last = out[out.length - 1];
    if (last && !m.weak && !last.weak && /^\s*(?:,|&|\+|and|aur|\/|\s)*\s*$/.test(text.slice(last.e, m.s)) && !/\n/.test(text.slice(last.e, m.s))) {
      last.e = m.e;
      last.dates = [...new Set([...last.dates, ...m.dates])].sort();
    } else if (last && !m.weak && !last.weak && new RegExp(`^\\s*${TO}\\s*(?:the\\s+)?$`).test(text.slice(last.e, m.s)) && m.dates[0]! > last.dates[0]!) {
      last.e = m.e;   // "from tomorrow till 31 Dec"
      last.dates = span(last.dates[0]!, m.dates[m.dates.length - 1]!);
    } else out.push({ ...m });
  }
  return out;
}

/* ---------- Times ---------- */

const ONE = '(?:(\\d{1,2})(?:[:.](\\d{2}))?\\s*(am|pm)?|(\\d{4})|(noon|midnight|midnite))\\s*(?:hrs?\\b|h\\b|hours?\\b)?';
function reading(h?: string, m?: string, mer?: string, four?: string, word?: string): Clock | null {
  if (word) return { min: word === 'noon' ? 720 : 0, fixed: true };
  if (four) { const x = +four.slice(0, 2), y = +four.slice(2); return x < 25 && y < 60 ? { min: (x % 24) * 60 + y, fixed: true } : null; }
  const x = Number(h), y = Number(m ?? 0);
  if (h === undefined || x > 24 || y > 59) return null;
  if (mer) return x > 12 ? { min: x * 60 + y, fixed: true } : { min: ((x % 12) + (mer === 'pm' ? 12 : 0)) * 60 + y, fixed: true };
  return { min: (x % 24) * 60 + y, fixed: x > 12 || x === 0 || (h.length === 2 && h[0] === '0') };
}
const KIND: Record<string, 'morning' | 'evening' | 'night'> = { morning: 'morning', subah: 'morning', breakfast: 'morning', day: 'morning', am: 'morning', evening: 'evening', afternoon: 'evening', dinner: 'evening', shaam: 'evening', sham: 'evening', pm: 'evening', night: 'night', overnight: 'night', raat: 'night' };

function findTimes(text: string, jobsRe: string): { marks: TimeMark[]; text: string } {
  const marks: TimeMark[] = [];
  let t = text;
  const put = (m: RegExpMatchArray, x: Omit<TimeMark, 's' | 'e'>) => { const at = { s: m.index!, e: m.index! + m[0].length }; marks.push({ ...at, ...x }); t = hide(t, at); };
  const notTime = new RegExp(`^\\s*(?:${FILL})*\\s*(?:${jobsRe}|${PEOPLE}|days?|nights?)\\b`);
  for (const m of [...t.matchAll(new RegExp(`(?<![\\d:/.])${ONE}\\s*(?:-|to|till|til|until|upto|up to|>)\\s*${ONE}(?![\\d/])`, 'g'))]) {
    const from = reading(m[1], m[2], m[3], m[4], m[5]), to = reading(m[6], m[7], m[8], m[9], m[10]);
    if (!from || !to) continue;
    const bare = !m[2] && !m[3] && !m[4] && !m[5] && !m[7] && !m[8] && !m[9] && !m[10];
    if (bare && notTime.test(t.slice(m.index + m[0].length))) continue;   // "4 to 5 waiters"
    put(m, { from, to });
  }
  for (const m of [...t.matchAll(/(?<![\d:/.])(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\s+(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/g)]) put(m, { from: reading(m[1], m[2], m[3])!, to: reading(m[4], m[5], m[6])! });
  for (const m of [...t.matchAll(/(?<![\d:/.])(?:(\d{1,2})[:.](\d{2})\s*(am|pm)?|(\d{1,2})\s*(am|pm)|(\d{4})\s*(?:hrs?|h)\b|(noon|midnight|midnite))(?:\s*(?:hrs?|h)\b)?(?![\d/])/g)]) {
    const from = m[4] ? reading(m[4], undefined, m[5]) : reading(m[1], m[2], m[3], m[6], m[7]);
    if (from) put(m, { from });
  }
  // "Reporting time: 4 pm. Finish: 1 am"
  marks.sort((a, b) => a.s - b.s);
  for (let i = marks.length - 1; i > 0; i--) {
    const a = marks[i - 1]!, b = marks[i]!;
    if (!a.from || a.to || !b.from || b.to || b.s - a.e > 40 || !/\b(?:finish\w*|end\w*|until|till|off|out|clos\w*)\b/.test(t.slice(a.e, b.s))) continue;
    a.to = b.from; a.e = b.e; marks.splice(i, 1);
  }
  for (const m of [...t.matchAll(/\b(?:at|from|by|@)\s*(\d{1,2})\b(?!\s*(?:-|\/|\d))/g)]) {
    if (!notTime.test(t.slice(m.index + m[0].length))) put(m, { from: reading(m[1])! });
  }
  for (const m of [...t.matchAll(/\b(\d{1,2})\s*-?\s*(?:hours?|hrs?|ghante)\b/g)]) if (+m[1]! >= 3 && +m[1]! <= 14) put(m, { hours: +m[1]! });
  for (const m of [...t.matchAll(/\b(morning|subah|breakfast|evening|afternoon|dinner|shaam|sham|overnight|night|raat|(?:day|am|pm)(?=\s+shift))(?:\s+(?:shift|duty|time))?\b/g)]) put(m, { kind: KIND[m[1]!]! });
  return { marks: marks.sort((a, b) => a.s - b.s), text: t };
}

type Hours = { start: string; end: string; shiftId: string | null; check: string[] };
/** Turns what was written into a start and an end, with the hotel's own shifts as the first guess. */
function hours(m: TimeMark | undefined, extra: { kind?: TimeMark['kind']; hours?: number }, shifts: ReadShift[]): Hours {
  const kind = m?.kind ?? extra.kind;
  const exact = (a: number, b: number) => shifts.find((s) => minutes(s.start_time) === a % 1440 && minutes(s.end_time) === b % 1440);
  const done = (a: number, b: number, check: string[] = []): Hours => ({ start: clock(a), end: clock(b), shiftId: exact(a, b)?.id ?? null, check });
  const fits = (a: number) => !kind || (kind === 'morning' ? a >= 240 && a < 720 : kind === 'evening' ? a >= 720 && a < 1320 : a >= 1020 || a < 240);
  /** "8 to 5" is a day, "6 to 2" is an evening: people rarely start before 7 or after 19. */
  const usual = (a: number) => a >= 420 && a < 1140;
  const either = (c: Clock) => (c.fixed ? [c.min] : [c.min, (c.min + 720) % 1440]);
  if (m?.from && m.to) {
    let pairs = either(m.from).flatMap((a) => either(m.to!).map((b) => [a, b] as const)).filter(([a, b]) => length(a, b) >= 120 && length(a, b) <= 900);
    if (!pairs.length) pairs = [m.from.min, (m.from.min + 720) % 1440].flatMap((a) => [m.to!.min, (m.to!.min + 720) % 1440].map((b) => [a, b] as const)).filter(([a, b]) => length(a, b) >= 120 && length(a, b) <= 900);
    if (pairs.some(([a]) => fits(a))) pairs = pairs.filter(([a]) => fits(a));
    const good = pairs.filter(([a, b]) => length(a, b) >= 300);
    if (good.length) pairs = good;
    pairs.sort((x, y) => Number(!!exact(...y)) - Number(!!exact(...x)) || Number(usual(y[0])) - Number(usual(x[0])) || Math.abs(length(...x) - 540) - Math.abs(length(...y) - 540));
    const [a, b] = pairs[0] ?? [m.from.min, m.to.min];
    return done(a, b, pairs.length > 1 ? ['The message does not say am or pm'] : []);
  }
  if (m?.from) {
    const at = either(m.from), named = at.filter(fits), can = named.length ? named : at;
    const a = can.find((x) => shifts.some((s) => minutes(s.start_time) === x)) ?? can.find(usual) ?? can[can.length - 1]!;
    const own = shifts.find((s) => minutes(s.start_time) === a);
    const b = extra.hours ? a + extra.hours * 60 : own ? minutes(own.end_time) : a + 540;
    return done(a, b, [...(can.length > 1 ? ['The message does not say am or pm'] : []), ...(extra.hours ? [] : ['No finish time in the message'])]);
  }
  const s = (kind && shifts.find((x) => x.kind === kind)) ?? shifts[0];
  const why = kind ? `Only "${kind}" is written, so check the hours` : 'No time in the message';
  if (!s) return done(420, 960, [why]);
  const a = minutes(s.start_time);
  return done(a, extra.hours ? a + extra.hours * 60 : minutes(s.end_time), [why]);
}

/** The company's own shift with exactly these hours. A hotel's own shift comes before one for all hotels. */
export function matchShift(ctx: Pick<ReadContext, 'shifts'>, hotelId: string | null, start: string, end: string): string | null {
  const same = ctx.shifts.filter((s) => (!s.hotel_id || s.hotel_id === hotelId) && s.start_time.slice(0, 5) === start && s.end_time.slice(0, 5) === end);
  return (same.find((s) => s.hotel_id) ?? same[0])?.id ?? null;
}

/* ---------- How many of which job ---------- */

function findItems(text: string, jobs: { re: string; id: string }[]): Item[] {
  const items: Item[] = [];
  let t = text;
  const any = jobs.map((j) => j.re).join('|');
  const jobOf = (w: string) => jobs.find((j) => new RegExp(`^(?:${j.re})$`).test(w.trim()))?.id ?? null;
  const put = (s: number, e: number, jobId: string | null, count: number, unsure?: string) => { items.push({ s, e, jobId, count, unsure }); t = hide(t, { s, e }); };
  const before = () => {
    for (const m of [...t.matchAll(new RegExp(`(?<![\\w:/.])(?:(\\d{1,3})\\s*(?:-|to|or)\\s*)?(${NUM})(?![\\w:])(?:${FILL}){0,8}?\\s*\\b(${any})\\b`, 'g'))]) {
      if (m[0].includes('\n')) continue;
      put(m.index, m.index + m[0].length, jobOf(m[3]!), amount(m[2]!), m[1] ? `The message says ${m[1]} to ${m[2]}` : undefined);
    }
  };
  const after = () => {
    for (const m of [...t.matchAll(new RegExp(`\\b(${any})\\b[ ]*(?:staff|needed|required|req)?[ ]*(?:[:=x×(]|-|\\.)*[ ]*(\\d{1,3})\\b(?![:/]|\\s*(?:am|pm|hrs?|hours?))`, 'g'))]) put(m.index, m.index + m[0].length, jobOf(m[1]!), Number(m[2]));
  };
  // "Waiters: 6" in lists, "6 waiters" in sentences: each line is read the way it starts.
  const lines = t.split('\n').filter((l) => new RegExp(`\\b(?:${any})\\b`).test(l) && /\d/.test(l));
  const jobFirst = lines.filter((l) => l.search(new RegExp(`\\b(?:${any})\\b`)) < l.search(/\d/)).length > lines.length / 2;
  if (jobFirst) { after(); before(); } else { before(); after(); }
  for (const m of [...t.matchAll(new RegExp(`(?<![\\w:/.])(${NUM})(?![\\w:])(?:${FILL}){0,8}?\\s*\\b${PEOPLE}\\b`, 'g'))]) if (!m[0].includes('\n')) put(m.index, m.index + m[0].length, null, amount(m[1]!));
  // "Position: waiter. Qty: 6"
  const total = !items.length && new RegExp(`\\b(?:qty|quantity|numbers?|no|nos|total|count|headcount|required|needed)\\b[ .:=-]*(?:of\\s+\\w+[ .:=-]*)?(\\d{1,3})\\b(?![:/])`).exec(t);
  if (total) for (const m of [...t.matchAll(new RegExp(`\\b(${any})\\b`, 'g'))].slice(0, 1)) put(m.index, m.index + m[0].length, jobOf(m[1]!), Number(total[1]));
  // "we have only 2 waiters, send 3 more"
  for (const m of [...t.matchAll(new RegExp(`(?<![\\w:/.])(${NUM})\\s+(?:more|extra|additional)\\b`, 'g'))]) {
    const same = items.filter((x) => x.s < m.index).sort((a, b) => b.s - a.s)[0];
    if (same) put(m.index, m.index + m[0].length, same.jobId, amount(m[1]!));
  }
  if (items.length > 1) for (const x of [...items]) if (/\b(?:have|has|got|only|came)\s+(?:only\s+)?$/.test(text.slice(0, x.s))) items.splice(items.indexOf(x), 1);
  // "4 people ... for stewarding"
  const loose = [...new Set([...t.matchAll(new RegExp(`\\b(${any})\\b`, 'g'))].map((m) => jobOf(m[1]!)))];
  if (loose.length === 1) for (const x of items) x.jobId ??= loose[0]!;
  if (!items.length) for (const m of [...t.matchAll(new RegExp(`\\b(${any})\\b`, 'g'))]) put(m.index, m.index + m[0].length, jobOf(m[1]!), 1, 'The message does not say how many');
  return items.filter((x) => x.count > 0).sort((a, b) => a.s - b.s);
}

/* ---------- What belongs together ---------- */

/** The mark that goes with an item: in its own line first ("10 waiters 5pm-1am" or "Saturday: 10 waiters"), then the nearest one above, then below. */
function belongs<T extends Span>(item: Item, items: Item[], marks: T[], text: string): T | undefined {
  if (marks.length < 2) return marks[0];
  const from = text.lastIndexOf('\n', item.s) + 1;
  const end = text.indexOf('\n', item.e);
  const to = end < 0 ? text.length : end;
  const line = marks.filter((m) => m.s >= from && m.e <= to);
  const mates = items.filter((x) => x.s >= from && x.e <= to);
  if (line.length) {
    const leads = line[0]!.s < mates[0]!.s;
    if (leads) { const b = line.filter((m) => m.s < item.s); if (b.length) return b[b.length - 1]; }
    const next = items.find((x) => x.s > item.s)?.s ?? text.length;
    return line.find((m) => m.s >= item.e && m.s < next) ?? line.find((m) => m.s >= item.e) ?? line[line.length - 1];
  }
  const above = marks.filter((m) => m.e <= from);
  return above[above.length - 1] ?? marks.find((m) => m.s >= to);
}

/** A mark below, in a line that asks for somebody else: "5 waiters" and then "3 stewards tomorrow". It may be meant for both, or not. */
function borrowed(mark: Span | undefined, item: Item, items: Item[], text: string, above = false): boolean {
  if (!mark || (mark.s < item.e && !above) || !text.slice(Math.min(mark.e, item.e), Math.max(mark.s, item.s)).includes('\n')) return false;
  const from = text.lastIndexOf('\n', mark.s) + 1, stop = text.indexOf('\n', mark.e);
  return items.some((x) => x.s >= from && (stop < 0 || x.e <= stop));
}

/** Whether a clock time and a word such as "evening" are about the same item. */
function goesWith(c: Span, word: Span, item: Item, items: Item[], text: string): boolean {
  const between = (a: Span, b: Span): Span => (a.s < b.s ? { s: a.e, e: b.s } : { s: b.e, e: a.s });
  const free = (gap: Span) => !items.some((x) => x !== item && x.s >= gap.s && x.e <= gap.e);
  const split = /[,;.\n]/.test(text.slice(c.e, word.s)) && c.s < word.s;
  if (items.length === 1) return true;
  if (split && word.s < item.s) return false;
  const next = between(c, word);
  return free(between(c, item)) || (next.e - next.s < 12 && !items.some((x) => x.s >= next.s && x.e <= next.e));
}

const NOTES: [RegExp, string][] = [
  [/\b(?:females?|ladies|lady|girls?)\b/, 'female'], [/\b(?:males?|gents|boys?)\b(?!\s*rooms?)/, 'male'], [/\bexperience(?:d)?\b/, 'experienced'],
  [/\b(?:black|white)\s+(?:shoes|shirt|trousers|pants|uniform)\b|\buniforms?\b/, 'uniform'], [/\btransport(?:ation)?\b/, 'transport'], [/\b(?:meals?|food)\b/, 'meals'],
];
const CANCEL = /\b(?:cancel(?:led|ed|lation)?|not\s+(?:needed|required)|(?:do\s*n'?t|dont|do not|no longer)\s+(?:need|require|send)|no\s+need|reduce|nahi\s+chahiye|mat\s+bhej\w*)\b/;

export function readHotelMessage(text: string, ctx: ReadContext): ReadMessage {
  const requests: HotelRequest[] = [];
  const jobs = jobWords(ctx.jobs);
  const jobsRe = jobs.map((j) => j.re).join('|') || '(?!)';
  const all = tidy(text);
  for (const part of bySender(all)) {
    let t = part.text.replace(/\bgood\s*(?:morning|evening|afternoon|night|day)\b/g, (x) => ' '.repeat(x.length));
    const hotelMarks = findHotels(t, ctx.hotels);
    for (const h of hotelMarks) t = hide(t, h);
    const dayMarks = findDays(t, ctx.today);
    const tonight = /\b(?:tonight|tonite)\b/.test(t);
    for (const d of dayMarks) t = hide(t, d);
    const found = findTimes(t, jobsRe);
    t = found.text;
    const items = findItems(t, jobs);
    const clocks = found.marks.filter((m) => m.from), words = found.marks.filter((m) => m.kind), lengths = found.marks.filter((m) => m.hours);
    const sender = hotelMarks.length ? [] : hotelOfSender(part.who, ctx.hotels);
    for (const it of items) {
      const check: string[] = [];
      const other = (m: Span | undefined) => borrowed(m, it, items, t);
      const named = belongs(it, items, hotelMarks, t);
      const ids = named?.ids ?? sender;
      if (ids.length === 1 && other(named)) check.push('The hotel stands in another line, so check it');
      const hotelId = ids.length === 1 ? ids[0]! : null;
      const shifts = ctx.shifts.filter((s) => !s.hotel_id || s.hotel_id === hotelId).sort((a, b) => Number(!!b.hotel_id) - Number(!!a.hotel_id));
      const strong = belongs(it, items, dayMarks.filter((d) => !d.weak), t);
      const days = !strong || other(strong) ? belongs(it, items, dayMarks.filter((d) => d.weak), t) ?? strong : strong;
      if (other(days) && !days?.weak) check.push('The day stands in another line, so check it');
      let word = belongs(it, items, words, t);
      if (borrowed(word, it, items, t, true)) word = undefined;
      const time = belongs(it, items, [...clocks, ...words].sort((a, b) => a.s - b.s), t);
      // A clock time beats a word such as "evening", unless that clock time belongs to another job in the message.
      const near = time?.kind ? clocks.find((c) => goesWith(c, time, it, items, t)) ?? time : time;
      const h = hours(near, { kind: near?.kind ?? word?.kind ?? (tonight ? 'evening' : undefined), hours: belongs(it, items, lengths, t)?.hours }, shifts);
      if (other(near)) check.push('The time stands in another line, so check it');
      let dates = days?.dates ?? [addDays(ctx.today, 1)];
      if (!days) check.push('No day in the message, so it is set to tomorrow');
      else if (days.weak) check.push('The message only says it is urgent, so it is set to today');
      const past = dates.filter((d) => d < ctx.today);
      if (past.length) { dates = dates.filter((d) => d >= ctx.today); check.push('A day in the message has passed'); }
      if (dates.length > 14) { dates = dates.slice(0, 14); check.push('Only the first 14 days'); }
      if (!dates.length) dates = [addDays(ctx.today, 1)];
      if (it.unsure) check.push(it.unsure);
      if (it.count > 100) check.push('More than 100 people at once');
      const from = t.lastIndexOf('\n', it.s) + 1, stop = t.indexOf('\n', it.e);
      const line = part.text.slice(from, stop < 0 ? undefined : stop);
      const mates = items.filter((x) => x.s >= from && (stop < 0 || x.e <= stop));
      const mine = mates.length > 1 ? part.text.slice(it.s, items.find((x) => x.s > it.s && mates.includes(x))?.s ?? (stop < 0 ? undefined : stop)) : line;
      const skillIds = (ctx.skills ?? []).filter((s) => s.kind === 'language' && s.name.toLowerCase() !== 'english' && new RegExp(`\\b${esc(s.name.toLowerCase())}\\b`).test(mine)).map((s) => s.id);
      requests.push({ hotelId, jobId: it.jobId, count: Math.min(100, it.count), dates, start: h.start, end: h.end, shiftId: h.shiftId, skillIds, check: [...check, ...h.check] });
    }
  }
  return { requests, notes: requests.length ? NOTES.filter(([re]) => re.test(all)).map(([, n]) => n) : [], cancels: CANCEL.test(all) };
}
