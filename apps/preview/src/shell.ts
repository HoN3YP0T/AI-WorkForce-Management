// The page around the three programs: loads the data once, hands it to all three, and lets you pick who is signed in.
import { COLOR_OPTIONS, DEFAULT_COLOR, isColor, palettes, type ColorName } from '../../../packages/tokens/src/palettes';
import { alertScreen } from '../../../packages/validation/src/alerts';
import { START } from './clock.mjs';
import type { Answer, Ask } from './rest';

declare const SIZES: Record<string, number>;
type Name = 'site' | 'office' | 'staff';
type Person = { email: string; name: string; job: string; why: string };
type Downloads = { save: (f: { filename: string; data: Blob }) => Promise<unknown> };

const $ = <T extends HTMLElement = HTMLElement>(q: string, from: ParentNode = document) => from.querySelector<T>(q)!;
const stage = $('.stage'), fill = $('#fill'), step = $('#step');

/* ---------- The data and rules, in a worker ---------- */

const worker = new Worker(new URL('worker.js', location.href), { type: 'module' });
const waiting = new Map<number, (v: never) => void>();
let count = 0, shift = START - Date.now();
const call = <T>(m: Record<string, unknown>) => new Promise<T>((ok) => { const id = ++count; waiting.set(id, ok as (v: never) => void); worker.postMessage({ ...m, id }); });

worker.onmessage = (e: MessageEvent) => {
  const m = e.data as { kind: string; id: number; part: number; answer: never; shift: number; people: Person[]; message: string; list: Rang[] };
  if (m.kind === 'rang') rang(m.list);
  if (m.kind === 'answer') { waiting.get(m.id)?.(m.answer); waiting.delete(m.id); }
  if (m.kind === 'progress') fill.style.width = `${Math.round(m.part * 85)}%`;
  if (m.kind === 'opening') { fill.style.width = '92%'; step.textContent = 'Opening the program'; }
  if (m.kind === 'failed') fail(m.message);
  if (m.kind === 'ready') { shift = m.shift; ready(m.people); }
};
worker.onerror = (e) => fail(e.message || 'The page could not start');
function fail(why: string) { step.textContent = `It did not open: ${why.replace(/\.$/, "")}. Close this page and open it again.`; fill.style.background = '#B5341A'; }

/* ---------- The three programs ---------- */

const src: Record<Name, string> = { site: 'site/index.html', office: 'office/index.html', staff: 'staff/index.html' };
const frames: Partial<Record<Name, { el: HTMLIFrameElement; port?: MessagePort; open?: string }>> = {};
const who = (n: Name) => $<HTMLSelectElement>(`select[data-who=${n}]`).value;

function show(n: Name, open?: string) {
  const f = frames[n];
  if (f && open && n === 'site') { f.port?.postMessage({ open }); return; }
  if (f && !open) return;
  f?.el.remove();
  const el = document.createElement('iframe');
  el.title = { site: 'Office website', office: 'Office phone app', staff: 'Staff phone app' }[n];
  el.src = src[n];
  frames[n] = { el, open };
  $(`[data-pane=${n}] ${n === 'site' ? '.hold' : '.screen'}`).append(el);
}

addEventListener('message', async (e) => {
  if ((e.data as { preview?: string })?.preview !== 'hello') return;
  const n = (Object.keys(frames) as Name[]).find((k) => frames[k]!.el.contentWindow === e.source);
  if (!n) return;
  const f = frames[n]!;
  const session = await call<{ user: { id: string } }>({ kind: 'login', email: who(n) });
  const wire = new MessageChannel();
  f.port = wire.port1;
  wire.port1.onmessage = async (m: MessageEvent) => {
    const d = m.data as { kind: string; id: number; ask: Ask; name: string; blob: Blob };
    if (d.kind === 'ask') { const answer = await call<Answer>({ kind: 'ask', ask: d.ask }); wire.port1.postMessage({ id: d.id, answer }); if (answer.changed) tellOthers(n); }
    if (d.kind === 'place') wire.port1.postMessage({ id: d.id, answer: await call({ kind: 'place', user: session.user.id }) });
    if (d.kind === 'save') save(d.name, d.blob);
    if (d.kind === 'clear') $(`[data-pane=${n}] .alerts`).replaceChildren();
  };
  f.el.contentWindow!.postMessage({ preview: 'go', shift, session, open: f.open, color }, '*', [wire.port2]);
});

/* ---------- Alerts on the phones ---------- */

type Rang = { notification_id: string; app: 'employee' | 'admin'; email: string; name: string; job: string | null; kind: string; title: string; body: string; payload: Record<string, unknown>; urgent: boolean };
const paneOf = (r: Rang): 'office' | 'staff' => (r.app === 'employee' ? 'staff' : 'office');

/** One alert the way Android shows it. */
function banner(r: Rang, press: () => void) {
  const b = document.createElement('button'), top = document.createElement('small'), h = document.createElement('b'), s = document.createElement('span');
  b.type = 'button'; b.className = 'alert'; b.dataset.app = r.app;
  b.innerHTML = '<svg viewBox="0 0 1024 1024" aria-hidden="true"><use href="#mark"/></svg>';
  top.textContent = `${r.app === 'employee' ? 'MyWorkforce' : 'Workforce Ops'} · now`; h.textContent = r.title; s.textContent = r.body;
  const words = document.createElement('div'); words.append(top, h, s); b.append(words);
  b.onclick = () => { b.remove(); press(); };
  return b;
}

/** Phones on screen show the alert themselves. For everybody else a card in the corner shows whose phone rang. */
function rang(list: Rang[]) {
  const away: Rang[] = [];
  for (const r of list) {
    const n = paneOf(r), f = frames[n];
    if (!f?.port || who(n) !== r.email) { away.push(r); continue; }
    f.port.postMessage({ ring: r });
    if (!$(`[data-pane=${n}]`).classList.contains('on')) { away.push(r); continue; }
    const box = $(`[data-pane=${n}] .alerts`), b = banner(r, () => f.port?.postMessage({ press: r }));
    box.prepend(b);
    while (box.children.length > 2) box.lastElementChild!.remove();
    setTimeout(() => b.remove(), r.urgent ? 14_000 : 9000);
  }
  if (away.length) corner(away);
}

let gone = 0;
function corner(list: Rang[]) {
  const box = $('.rang'), r = list.find((x) => x.app === 'employee') ?? list[0]!, others = new Set(list.map((x) => x.email)).size - 1;
  const cap = document.createElement('p'), close = document.createElement('button');
  cap.textContent = `${r.app === 'employee' ? `${r.name}’s phone rang` : `${r.name}’s office phone rang`}${others > 0 ? `, and ${others} more` : ''}`;
  close.type = 'button'; close.className = 'x'; close.setAttribute('aria-label', 'Close'); close.textContent = '×'; close.onclick = () => { box.hidden = true; };
  cap.append(close);
  box.replaceChildren(cap, banner(r, () => { box.hidden = true; openPhone(r); }));
  box.hidden = false;
  clearTimeout(gone); gone = window.setTimeout(() => { box.hidden = true; }, 12_000);
}

/** The phone of this person, on the screen the alert opens. */
function openPhone(r: Rang) {
  const n = paneOf(r), pick = $<HTMLSelectElement>(`select[data-who=${n}]`), to = alertScreen(r.app, r);
  if (![...pick.options].some((o) => o.value === r.email)) pick.append(new Option(r.job ? `${r.name}, ${r.job}` : r.name, r.email));
  pick.value = r.email;
  frames[n]?.el.remove(); delete frames[n];
  back[n] = to ? to.pathname + (to.params ? `?${new URLSearchParams(to.params)}` : '') : '/notifications';
  if (small.matches) tab = n; else if (n === 'staff' && tab === 'site') beside = true; else tab = 'phones';
  layout();
}

/* ---------- Colours: one switch for all three ---------- */

const KEY = 'workforce.color';
let color: ColorName = DEFAULT_COLOR;
function kept(): ColorName { try { const v = localStorage.getItem(KEY); return isColor(v) ? v : DEFAULT_COLOR; } catch { return DEFAULT_COLOR; } }
/** The website changes at once. A phone app reads its colours when it opens, so it opens again on the same screen. */
function paint(next: ColorName, tell = true) {
  const changed = next !== color;
  color = next;
  const c = palettes[next].colors, root = document.documentElement.style;
  const set = { main: c.main, mid: c.skyMid, low: c.skyLow, bar: c.night, hi: c.highlight, 'on-hi': next === 'gold' ? c.main : c.text, soft: c.heroText, tint: c.tint, sign: next === 'gold' ? c.highlight : c.accent };
  for (const [k, v] of Object.entries(set)) root.setProperty(`--${k}`, v);
  for (const b of document.querySelectorAll<HTMLElement>('[data-color]')) b.setAttribute('aria-checked', String(b.dataset.color === next));
  if (!changed) return;
  try { localStorage.setItem(KEY, next); } catch { /* private window */ }
  if (tell) frames.site?.port?.postMessage({ color: next });
  for (const n of ['office', 'staff'] as Name[]) {
    const f = frames[n];
    if (!f) continue;
    let at: string | undefined;
    try { const l = f.el.contentWindow!.location; at = l.pathname + l.search; } catch { /* starts at the front */ }
    f.el.remove(); delete frames[n];
    const pane = $(`[data-pane=${n}]`);
    if (pane.classList.contains('on')) show(n, at); else back[n] = at;
  }
}
const back: Partial<Record<Name, string>> = {};

const later: Partial<Record<Name, number>> = {};
function tellOthers(from: Name) {
  for (const k of Object.keys(frames) as Name[]) if (k !== from) { clearTimeout(later[k]); later[k] = window.setTimeout(() => frames[k]?.port?.postMessage({ look: true }), 400); }
}

async function save(filename: string, data: Blob) {
  const claude = (window as unknown as { claude?: { use: (n: string) => Promise<unknown> } }).claude;
  const downloads = (await claude?.use('downloads').catch(() => null)) as Downloads | null | undefined;
  if (!downloads) return toast('Saving files is not possible here. It works in the real website.');
  downloads.save({ filename, data }).then(() => toast(`Saved ${filename}`), () => toast('The file was not saved.'));
}
let hide = 0;
function toast(text: string) { const t = $('.toast'); t.textContent = text; t.hidden = false; clearTimeout(hide); hide = window.setTimeout(() => { t.hidden = true; }, 4000); }

/* ---------- What is on screen ---------- */

const small = matchMedia('(max-width: 900px)');
let tab: 'site' | 'phones' | 'office' | 'staff' = 'site', beside = false;

function layout() {
  if (small.matches && tab === 'phones') tab = 'office';
  if (!small.matches && (tab === 'office' || tab === 'staff')) tab = 'phones';
  const on: Name[] = tab === 'site' ? (beside && !small.matches ? ['site', 'staff'] : ['site']) : tab === 'phones' ? ['office', 'staff'] : [tab];
  stage.dataset.tab = tab;
  for (const n of ['site', 'office', 'staff'] as Name[]) { $(`[data-pane=${n}]`).classList.toggle('on', on.includes(n)); if (on.includes(n)) { show(n, frames[n] ? undefined : back[n]); delete back[n]; } }
  for (const b of document.querySelectorAll<HTMLElement>('[data-tab][role=tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  $('#beside').hidden = tab !== 'site';
  $('.who').hidden = tab !== 'site';
  $('#beside').setAttribute('aria-pressed', String(beside));
  fit();
}
/** The phones keep a real phone's size, made smaller only where the window is lower than a phone. The website next
 *  to a phone is made a little smaller too, so it stays the computer version. */
function fit() {
  const web = $('.web .hold');
  frames.site?.el.style.setProperty('--k', String(small.matches ? 1 : Math.min(1, web.clientWidth / 1180)));
  for (const d of document.querySelectorAll<HTMLElement>('.device')) {
    const h = d.parentElement!;
    if (h.clientHeight) d.style.setProperty('--k', String(Math.min(1, (h.clientHeight - 16) / 812, (h.clientWidth - 16) / 392)));
  }
}
addEventListener('resize', fit);
small.addEventListener('change', layout);

const TRY: { title: string; text: string; go: () => void }[] = [
  { title: 'Send staff to a hotel', text: 'Website, Send staff: press the hotel, type how many of each job, press Send. The names fill in by themselves, press a name to choose somebody else. In the office app it is the second button at the bottom.', go: () => { tab = 'site'; layout(); show('site', '/send'); } },
  { title: 'See the whole week', text: 'Website, Weekly schedule: every hotel and day on one page. Press a day to say how many and send.', go: () => { tab = 'site'; layout(); show('site', '/roster/schedule'); } },
  { title: 'Make a staff phone ring', text: 'Website, Staff: tick people, press Give a duty and send. Their phones ring at once, also with the app closed. Press the alert to open that person’s phone on the new duty.', go: () => { tab = 'site'; layout(); show('site', '/staff'); } },
  { title: 'Read a hotel’s message', text: 'Paste what a hotel wrote on WhatsApp, such as “need 6 waiters tomorrow 6pm to 2am”. The best free people are ready to send, with the answer for the hotel. It is also on Today in the office app.', go: () => { tab = 'site'; layout(); show('site', '/roster/message'); } },
  { title: 'Try other colors', text: 'Press Blue, Teal, Sunset or Gold at the top. The website and both phone apps change together. On the website it is also under Settings, Look and colours.', go: () => { const row = $('.colors'); row.classList.remove('look'); void row.offsetWidth; row.classList.add('look'); } },
  { title: 'See what is worth knowing today', text: 'Website, Today: attendance against the last 2 weeks, hotels that stay short, people who are often late or have no work. Each card has one button.', go: () => { tab = 'site'; layout(); show('site', '/overview'); } },
  { title: 'Pick staff and give them a duty', text: 'Website, Staff: tick people and press Give a duty. In the office app: People, then Select.', go: () => { tab = 'site'; layout(); show('site', '/staff'); } },
  { title: 'Somebody did not come to work', text: 'Website, Today: scroll to the list of things that need someone, see who is missing in all hotels and ask the best 5 free people in one press.', go: () => { tab = 'site'; layout(); show('site', '/overview'); } },
  { title: 'Plan the week for all 40 hotels', text: 'Website, Roster: press Prepare this week, look at what is left empty, then send.', go: () => { tab = 'site'; layout(); show('site', '/roster'); } },
  { title: 'Pay 1,000 people', text: 'Website, Payroll: see every salary worked out from the clock-ins, and fix the ones with a problem in one press.', go: () => { tab = 'site'; layout(); show('site', '/payroll'); } },
  { title: 'Decide what the program does by itself', text: 'Website, Settings: ask missing staff, find a replacement, approve small requests, plan next week.', go: () => { tab = 'site'; layout(); show('site', '/settings/automatic'); } },
  { title: 'Ask for leave on the staff phone and approve it in the office', text: 'Staff app: Me, then Leave. It shows in Requests on the website and in the office app at once.', go: () => { if (small.matches) tab = 'staff'; else { tab = 'site'; beside = true; } layout(); show('site', '/requests'); } },
];

function ready(people: Person[]) {
  fill.style.width = '100%';
  const office = [['owner@example.com', 'Owner, sees everything'], ['ops@example.com', 'Operations'], ['hr@example.com', 'HR'], ['acc@example.com', 'Accountant']];
  for (const n of ['site', 'office'] as Name[]) $<HTMLSelectElement>(`select[data-who=${n}]`).append(...office.map(([v, t]) => new Option(t, v)));
  $<HTMLSelectElement>('select[data-who=staff]').append(...people.map((p) => new Option(`${p.name}, ${p.why}`, p.email)));
  for (const s of document.querySelectorAll<HTMLSelectElement>('select[data-who]')) s.onchange = () => { const n = s.dataset.who as Name; frames[n]?.el.remove(); delete frames[n]; show(n); };
  for (const b of document.querySelectorAll<HTMLElement>('[data-tab][role=tab]')) b.onclick = () => { tab = b.dataset.tab as typeof tab; layout(); };
  $('.colors').append(...COLOR_OPTIONS.map((o) => {
    const b = document.createElement('button'), dot = document.createElement('i');
    b.type = 'button'; b.dataset.color = o.value; b.title = o.note; b.setAttribute('role', 'radio');
    dot.style.background = `linear-gradient(${o.sample[0]} 45%, ${o.sample[1]})`;
    const now = document.createElement('i'); now.style.background = o.sample[2]; dot.append(now);
    b.append(dot, o.label.replace('Gulf teal', 'Teal').replace('Black and gold', 'Gold').replace('Blue sky', 'Blue'));
    b.onclick = () => paint(o.value);
    return b;
  }));
  paint(color);
  // Somebody picked another colour inside the website, in Settings.
  addEventListener('storage', (e) => { if (e.key === KEY) paint(kept(), false); });
  $('#beside').onclick = () => { beside = !beside; layout(); };
  $('#again').onclick = () => location.reload();
  const list = $('#todo'), open = $('#try');
  const toggle = (on: boolean) => { list.hidden = !on; open.setAttribute('aria-expanded', String(on)); };
  open.onclick = () => toggle(list.hidden);
  $('#todo ol').append(...TRY.map((t) => {
    const li = document.createElement('li'), b = document.createElement('button'), h = document.createElement('b'), s = document.createElement('span');
    h.textContent = t.title; s.textContent = t.text; b.append(h, s); li.append(b);
    b.onclick = () => { toggle(false); t.go(); };
    return li;
  }));
  addEventListener('keydown', (e) => { if (e.key === 'Escape') toggle(false); });
  addEventListener('pointerdown', (e) => { if (!list.hidden && !list.contains(e.target as Node) && e.target !== open) toggle(false); });
  addEventListener('blur', () => toggle(false));   // a press inside one of the programs
  const time = () => { const t = new Date(Date.now() + shift).toLocaleTimeString('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit' }); document.querySelectorAll('.time').forEach((x) => { x.textContent = t; }); };
  time(); setInterval(time, 5000);
  $('.bar').hidden = false; stage.hidden = false;
  if (small.matches) tab = 'site';
  layout();
  $('.load').classList.add('gone');
  setTimeout(() => $('.load').remove(), 500);
}

// Every visit starts fresh, so nothing the phones kept from the last one may stay. The look of the website may.
try { for (const k of Object.keys(localStorage)) if (!/^workforce\.(look|theme|color)$/.test(k)) localStorage.removeItem(k); } catch { /* private window */ }
color = kept();
paint(color);
worker.postMessage({ kind: 'start', sizes: SIZES });
