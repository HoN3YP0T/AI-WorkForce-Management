// Runs first in each of the three frames (website, office phone, staff phone): gets the login, the clock and the
// wire to the data from the page around it, then starts the real program.
import type { Answer } from './rest';

const me = document.currentScript as HTMLScriptElement;
const here = new URL('.', me.src).href;
const scripts = (me.dataset.run ?? '').split(' ').filter(Boolean).map((s) => new URL(s, here).href);
type Go = { preview: 'go'; shift: number; session: unknown; open?: string; theme?: string; color: string };

const dataUrl = (b: Blob) => new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.readAsDataURL(b); });
async function bodyText(body: unknown, type: string): Promise<string | null> {
  if (body == null || typeof body === 'string') return (body as string) ?? null;
  if (body instanceof FormData) { for (const v of body.values()) if (v instanceof Blob) return dataUrl(v); return null; }
  if (body instanceof Blob) return dataUrl(body);
  return dataUrl(new Blob([body as BufferSource], { type }));
}

function clock(shift: number) {
  const Real = Date;
  const Moved = function (this: unknown, ...a: unknown[]) {
    if (!new.target) return new Real(Real.now() + shift).toString();
    return a.length ? Reflect.construct(Real, a, new.target) : Reflect.construct(Real, [Real.now() + shift], new.target);
  } as unknown as DateConstructor;
  Object.setPrototypeOf(Moved, Real);
  Object.defineProperty(Moved, 'prototype', { value: Real.prototype });
  Moved.now = () => Real.now() + shift;
  window.Date = Moved;
}

/** The screens look again every minute. When another of the three programs saved something, they look at once. */
const looks = new Map<number, () => void>();
function watch() {
  const every = window.setInterval.bind(window), stop = window.clearInterval.bind(window);
  window.setInterval = ((fn: () => void, ms?: number, ...a: unknown[]) => { const h = every(fn, ms, ...a); if ((ms ?? 0) >= 20_000) looks.set(h, fn); return h; }) as typeof window.setInterval;
  window.clearInterval = ((h?: number) => { if (h !== undefined) looks.delete(h); stop(h); }) as typeof window.clearInterval;
}

function overlay(make: (box: HTMLElement) => void) {
  const back = document.createElement('div');
  back.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(6,10,26,.72);display:grid;place-items:center;padding:24px;cursor:pointer';
  make(back);
  back.onclick = () => back.remove();
  document.body.append(back);
}
function note(text: string) {
  const el = document.createElement('div');
  el.setAttribute('role', 'status');
  el.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:99999;background:#0C1330;color:#fff;border-radius:14px;padding:12px 18px;font:600 15px Figtree,system-ui,sans-serif;max-width:calc(100vw - 32px);box-shadow:0 10px 30px rgba(0,0,0,.3)';
  el.textContent = text;
  document.body.append(el);
  setTimeout(() => el.remove(), 4000);
}

const blobs = new Map<string, Blob>();
/** Things a page inside another page may not do by itself, done another way. */
function outside(port: MessagePort) {
  const make = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (b: Blob | MediaSource) => { const u = make(b); if (b instanceof Blob) blobs.set(u, b); return u; };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    const blob = this.download && blobs.get(this.href);
    if (blob) port.postMessage({ kind: 'save', name: this.download, blob }); else click.call(this);
  };
  const open = window.open.bind(window);
  window.open = ((url?: string | URL, target?: string, features?: string) => {
    const u = String(url ?? '');
    if (u.startsWith('data:image/')) { overlay((box) => { const i = new Image(); i.src = u; i.alt = 'Sample file'; i.style.cssText = 'max-width:100%;max-height:85vh;border-radius:14px;background:#fff'; box.append(i); }); return null; }
    if (u.startsWith('data:')) { note('The file opens here on a real phone or computer.'); return null; }
    if (/^(tel|sms|geo):/.test(u)) { note(u.startsWith('geo') ? 'On a real phone this opens the map to the hotel.' : `On a real phone this ${u.startsWith('sms') ? 'writes to' : 'calls'} ${decodeURIComponent(u.slice(4))}.`); return null; }
    if (u.startsWith('https://wa.me/')) { note('In real use this opens WhatsApp with the answer written for you.'); return null; }
    return open(url, target, features);
  }) as typeof window.open;
  window.print = () => note('Printing is switched off in this preview. It works in the real website.');
}

/** The website keeps its colour in the browser; the phone apps read it once, when they open. */
function paint(color: string) {
  try { localStorage.setItem('workforce.color', color); } catch { /* private window */ }
  Object.assign(window, { workforceColor: color });
}

type Ringing = { notification_id: string; kind: string; title: string; body: string; payload: Record<string, unknown> };
/** The phone's alerts, for the stand-in of expo-notifications (phone/push.js). */
function alerts(user: string, port: MessagePort) {
  type Fn = (x: unknown) => void;
  const received = new Set<Fn>(), pressed = new Set<Fn>();
  const shape = (a: Ringing) => ({ date: Date.now(), request: { identifier: a.notification_id, trigger: null, content: { title: a.title, body: a.body, data: { id: a.notification_id, kind: a.kind, title: a.title, payload: a.payload } } } });
  return {
    box: { token: `preview-phone:${user}`, received, pressed, clear: () => port.postMessage({ kind: 'clear' }) },
    ring: (a: Ringing) => received.forEach((f) => f(shape(a))),
    press: (a: Ringing) => pressed.forEach((f) => f({ notification: shape(a), actionIdentifier: 'press' })),
  };
}

function start(go: Go, port: MessagePort) {
  const phone = alerts((go.session as { user?: { id: string } } | null)?.user?.id ?? '', port);
  const waiting = new Map<number, (a: Answer) => void>();
  let n = 0;
  port.onmessage = (e: MessageEvent) => {
    const m = e.data as { id?: number; answer?: Answer; open?: string; look?: boolean; color?: string; ring?: Ringing; press?: Ringing };
    if (m.ring) phone.ring(m.ring);
    if (m.press) phone.press(m.press);
    if (m.color) { paint(m.color); window.dispatchEvent(new Event('workforce-appearance')); }
    if (m.look) for (const fn of [...looks.values()]) fn();
    if (m.id && m.answer) { waiting.get(m.id)?.(m.answer); waiting.delete(m.id); }
    if (m.open) location.hash = m.open;
  };
  const wire: typeof fetch = async (input, init) => {
    const req = input instanceof Request ? input : null;
    const headers: Record<string, string> = {};
    new Headers(init?.headers ?? req?.headers).forEach((v, k) => { headers[k] = v; });
    const body = await bodyText(init?.body ?? (req && req.method !== 'GET' ? await req.blob() : null), headers['content-type'] ?? '');
    const id = ++n;
    const a = await new Promise<Answer>((ok) => {
      waiting.set(id, ok);
      port.postMessage({ kind: 'ask', id, ask: { method: init?.method ?? req?.method ?? 'GET', url: req?.url ?? String(input), headers, body } });
    });
    return new Response(a.status === 204 ? null : a.body, { status: a.status, headers: a.headers });
  };
  clock(go.shift);
  watch();
  outside(port);
  const fetchReal = window.fetch.bind(window);
  // Photos taken or picked here are data: or blob: addresses, which this page may not fetch: read them directly.
  window.fetch = async (input, init) => {
    const u = String(input instanceof Request ? input.url : input);
    if (u.startsWith('blob:') && blobs.has(u)) return new Response(blobs.get(u));
    if (!u.startsWith('data:')) return fetchReal(input, init);
    const cut = u.indexOf(','), type = u.slice(5, cut).replace(/;.*$/, '');
    const bytes = /;base64$/.test(u.slice(0, cut)) ? Uint8Array.from(atob(u.slice(cut + 1)), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(u.slice(cut + 1)));
    return new Response(bytes, { headers: { 'content-type': type } });
  };
  const place = () => new Promise((ok) => { const id = ++n; waiting.set(id, ok as (a: Answer) => void); port.postMessage({ kind: 'place', id }); });
  const save = (name: string, blob: Blob) => port.postMessage({ kind: 'save', name, blob });
  paint(go.color);
  Object.assign(window, { preview: { fetch: wire, session: go.session, base: here, place, save, push: phone.box } });
  if (go.theme === 'dark' || go.theme === 'light') { try { localStorage.setItem('workforce.theme', go.theme); } catch { /* private window */ } }
  if (me.dataset.path) history.replaceState(null, '', go.open ?? me.dataset.path); else if (go.open) history.replaceState(null, '', '#' + go.open);
  (async () => { for (const src of scripts) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.body.append(s); }); port.postMessage({ kind: 'started' }); })();
}

addEventListener('message', function hello(e: MessageEvent) {
  if (e.source !== parent || (e.data as Go)?.preview !== 'go' || !e.ports[0]) return;
  removeEventListener('message', hello);
  start(e.data as Go, e.ports[0]);
});
parent.postMessage({ preview: 'hello' }, '*');
