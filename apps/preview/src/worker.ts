/// <reference lib="webworker" />
// Holds the whole program's data and rules for this page. Nothing here is saved or sent anywhere.
import { PGlite } from '@electric-sql/pglite';
import { START } from './clock.mjs';
import { files } from './files';
import { rest, Schema, type Answer, type Ask } from './rest';

const realNow = Date.now.bind(Date);
let shift = 0;

type User = { id: string; email: string };
let db: PGlite;
let schema: Schema;
const say = (m: unknown) => postMessage(m);

const b64 = (o: unknown) => btoa(JSON.stringify(o)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const unb64 = (s: string) => JSON.parse(atob(s.replaceAll('-', '+').replaceAll('_', '/')));
const factor = { id: '00000000-0000-4000-8000-000000000001', factor_type: 'totp', status: 'verified', friendly_name: 'Preview', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };
const userOf = (u: User) => ({ id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z', factors: [factor] });

/** The login a phone or browser keeps. The two-step code counts as given. */
function sessionFor(u: User) {
  const exp = Math.floor(Date.now() / 1000) + 90 * 86400;
  const claims = { sub: u.id, email: u.email, role: 'authenticated', aud: 'authenticated', aal: 'aal2', amr: [{ method: 'totp', timestamp: 1 }], session_id: 'preview', exp };
  return { access_token: `${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.eA`, token_type: 'bearer', expires_in: 90 * 86400, expires_at: exp, refresh_token: b64(u), user: userOf(u) };
}
const findUser = async (email: string) => (await db.query<User>('select id, email from auth.users where email = $1', [email.toLowerCase()])).rows[0];
const claimsOf = (ask: Ask) => { try { return unb64((ask.headers.authorization ?? '').split('.')[1]!) as Record<string, unknown>; } catch { return null; } };
const reply = (status: number, body: unknown): Answer => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

async function login(ask: Ask, path: string): Promise<Answer> {
  if (path.endsWith('/token')) {
    const b = JSON.parse(ask.body || '{}') as { email?: string; refresh_token?: string };
    const u = b.email ? await findUser(b.email) : b.refresh_token ? (unb64(b.refresh_token) as User) : undefined;
    return u ? reply(200, sessionFor(u)) : reply(400, { code: 'invalid_credentials', error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
  }
  if (path.endsWith('/user')) { const c = claimsOf(ask); return c ? reply(200, userOf({ id: c.sub as string, email: c.email as string })) : reply(401, { msg: 'No login' }); }
  return reply(200, {});
}

async function handle(ask: Ask): Promise<Answer> {
  const path = new URL(ask.url).pathname;
  if (path.startsWith('/rest/v1/')) return rest(db, schema, ask, claimsOf(ask));
  if (path.startsWith('/auth/v1/')) return login(ask, path);
  if (path.startsWith('/storage/v1/')) return files(db, ask, path, claimsOf(ask));
  return reply(404, { message: 'Not here' });
}

/** What the program does by itself every few minutes, in the owner's name. */
const automatic = () => db.query('select auto_run()').then(ring, (e) => console.warn('automatic', e.message));

/** Everybody's phone is known, as if they all allowed alerts. What happened before the visit has already rung. */
const phones = () => db.exec(`update notifications set sent_at = created_at where sent_at is null; insert into push_tokens (profile_id, app, fcm_token) select id, case when role = 'employee' then 'employee' else 'admin' end, 'preview-phone:' || id from profiles where active on conflict do nothing`);
/** Does the sender's work (supabase/functions/push): takes the alerts that wait and hands them to the page, which draws them on the phones. */
async function ring() {
  try {
    const list = (await db.query<{ notification_id: string }>(`select c.*, u.email, p.full_name as name, j.name as job from push_claim(500) c join push_tokens t on t.fcm_token = c.token join profiles p on p.id = t.profile_id
      join auth.users u on u.id = p.id left join employees e on e.id = p.employee_id left join job_roles j on j.id = e.job_role_id`)).rows;
    if (!list.length) return;
    await db.query('select push_done($1::uuid[])', [list.map((r) => r.notification_id)]);
    say({ kind: 'rang', list });
  } catch (e) { console.warn('alerts', e instanceof Error ? e.message : e); }
}

/** People worth opening on the staff phone: one for each thing that can happen to a person today. */
async function people() {
  return (await db.query<{ email: string; name: string; job: string; why: string }>(`
    with logins as (select e.*, j.name job from employees e join job_roles j on j.id = e.job_role_id join auth.users u on u.email = e.email where e.status = 'active'),
    pick as (
      (select 1 n, l.email, l.full_name, l.job, 'works tonight' why from logins l where l.email = 'staff@example.com')
      union all (select 2, l.email, l.full_name, l.job, 'was asked: are you coming?' from duty_asks a join duties d on d.id = a.duty_id join logins l on l.id = d.employee_id where d.ends_at > now() and not exists (select 1 from attendance_records r where r.duty_id = d.id) order by a.asked_at desc limit 1)
      union all (select 3, l.email, l.full_name, l.job, 'is at work now' from attendance_records r join duties d on d.id = r.duty_id join logins l on l.id = r.employee_id where r.clock_in_at is not null and r.clock_out_at is null and d.ends_at > now() order by d.ends_at limit 1)
      union all (select 4, l.email, l.full_name, l.job, 'can get an extra shift' from duty_offers c join logins l on l.id = c.employee_id where c.answer = 'waiting' limit 1))
    select email, full_name "name", job, why from pick order by n`)).rows;
}

/** The door of the hotel of the person's current or next shift, for trying the clock-in. */
async function place(id: string) {
  return (await db.query<{ lat: number; lng: number }>(`select h.lat, h.lng from duties d join hotels h on h.id = d.hotel_id join profiles p on p.employee_id = d.employee_id
    where p.id = $1 and d.status in ('sent', 'seen') and d.ends_at > now() order by d.starts_at limit 1`, [id])).rows[0] ?? { lat: 25.2048, lng: 55.2708 };
}

async function unzip(name: string, done: (bytes: number) => void): Promise<Uint8Array> {
  const res = await fetch(new URL(`data/${name}.wasm`, self.location.href));
  if (!res.ok || !res.body) throw new Error(`Could not load a part of the page (${res.status})`);
  const count = new TransformStream<Uint8Array, Uint8Array>({ transform(chunk, c) { done(chunk.byteLength); c.enqueue(chunk); } });
  return new Uint8Array(await new Response(res.body.pipeThrough(count).pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

async function start(sizes: Record<string, number>) {
  shift = START - realNow();
  Date.now = () => realNow() + shift;
  const total = Object.values(sizes).reduce((a, b) => a + b, 0);
  let got = 0;
  const tick = (n: number) => { got += n; say({ kind: 'progress', part: Math.min(got / total, 1) }); };
  const [engine, disk, state, extra] = await Promise.all([unzip('engine', tick), unzip('files', tick), unzip('start', tick), unzip('crypto', tick)]);
  say({ kind: 'opening' });
  // PGlite fetches this part itself, and reads it wrongly ("File is corrupted") when the web host sends files compressed.
  // So it gets the part already unpacked, marked the way PGlite recognises, whatever the host does.
  const bundle = new URL('data/crypto.wasm', self.location.href), load = self.fetch.bind(self);
  self.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => String(input) === bundle.href
    ? new Response(extra as BodyInit, { headers: { 'Content-Encoding': 'gzip' } }) : load(input, init)) as typeof fetch;
  const crypto = { name: 'pgcrypto', setup: async () => ({ bundlePath: bundle }) };
  const none = new WebAssembly.Module(Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0));   // making a new copy is never needed: the start state is loaded
  db = await PGlite.create({ pgliteWasmModule: await WebAssembly.compile(engine as BufferSource), initdbWasmModule: none, fsBundle: new Blob([disk as BlobPart]), loadDataDir: new Blob([state as BlobPart]), extensions: { pgcrypto: crypto } });
  schema = await Schema.read(db);
  await phones();
  shift = START - realNow();   // the visit starts when the page is ready, not when the download began
  say({ kind: 'ready', shift, people: await people() });
  setInterval(automatic, 5 * 60_000);
}

onmessage = async (e: MessageEvent) => {
  const m = e.data as { kind: string; id: number; ask: Ask; email: string; user: string; sizes: Record<string, number> };
  try {
    if (m.kind === 'start') return await start(m.sizes);
    if (m.kind === 'ask') { const answer = await handle(m.ask); say({ kind: 'answer', id: m.id, answer }); if (answer.changed) await ring(); return; }
    if (m.kind === 'login') { const u = await findUser(m.email); return say({ kind: 'answer', id: m.id, answer: u ? sessionFor(u) : null }); }
    if (m.kind === 'place') return say({ kind: 'answer', id: m.id, answer: await place(m.user) });
    if (m.kind === 'people') return say({ kind: 'answer', id: m.id, answer: await people() });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (m.kind === 'start') say({ kind: 'failed', message });
    else say({ kind: 'answer', id: m.id, answer: reply(500, { message }) });
  }
};
