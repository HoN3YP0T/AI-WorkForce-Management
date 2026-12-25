import { generateKeyPairSync, createVerify } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ALERT_CHANNELS, alertScreen } from '../../packages/validation/src/alerts';
import { fcmMessage, sameKey, sendWaiting, type ServiceAccount, type Store, type Waiting } from '../functions/push/send';
import { freshDb, type TestDb } from './db';

// Alerts on the phones: whose phone, what it may say, and a made-up Firebase in place of Google's.
let db: TestDb;
const id: Record<string, string> = {};
const as = (who: string) => ({ uid: id[who]!, aal: 'aal2' as const });
const phone = (who: string, app: string, token: string) => db.as(as(who), 'select save_push_token($1, $2, $3)', [app, token, 'Test phone']);
const alert = (who: string, kind: string, title: string, body: string, payload = {}) =>
  db.admin('select notify(array[$1::uuid], $2, $3, $4, $5)', [id[who], kind, title, body, JSON.stringify(payload)]);
const claim = async (limit = 200) => (await db.as<Waiting>('service', 'select * from push_claim($1)', [limit])).rows;
const store: Store = { claim, done: async (ids, dead) => { await db.as('service', 'select push_done($1, $2)', [ids, dead]); } };

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
let project = 0;
const account = (): ServiceAccount => ({ project_id: `made-up-${++project}`, client_email: 'push@made-up.test', private_key: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string });
/** Firebase as its documentation describes it: gives a pass for a well-signed request and answers for each phone. */
function firebase(says: Record<string, { status: number; code: string }> = {}) {
  const rang: ReturnType<typeof fcmMessage>['message'][] = [];
  const http = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).includes('oauth2')) {
      const [h, c, s] = new URLSearchParams(String(init!.body)).get('assertion')!.split('.');
      const ok = createVerify('RSA-SHA256').update(`${h}.${c}`).verify(keys.publicKey, s!, 'base64url');
      return ok ? Response.json({ access_token: 'pass', expires_in: 3600 }) : Response.json({ error: 'invalid_grant' }, { status: 400 });
    }
    expect(new Headers(init!.headers).get('authorization')).toBe('Bearer pass');
    const m = (JSON.parse(String(init!.body)) as ReturnType<typeof fcmMessage>).message, bad = says[m.token];
    if (bad) return Response.json({ error: { status: bad.code, message: 'no', details: [{ errorCode: bad.code }] } }, { status: bad.status });
    rang.push(m);
    return Response.json({ name: 'ok' });
  }) as typeof fetch;
  return { rang, http };
}

beforeAll(async () => {
  db = await freshDb('workforce_test_push');
  for (const [who, role] of [['owner', 'owner'], ['ops', 'operations']]) {
    await db.admin('insert into staff_invites (email, role, full_name) values ($1, $2, $3)', [`${who}@test.local`, role, who]);
    id[who!] = await db.signUp(`${who}@test.local`);
  }
  const job = (await db.admin('select id from job_roles limit 1')).rows[0].id;
  let no = 8100;
  for (const who of ['asha', 'bilal']) {
    await db.admin(`insert into employees (staff_no, full_name, email, phone, job_role_id, joined_on) values ($1, $2, $3, $4, $5, '2026-01-01')`, [String(++no), who, `${who}@test.local`, `+97150000${no}`, job]);
    id[who] = await db.signUp(`${who}@test.local`);
  }
});
beforeEach(async () => { await db.admin('truncate push_tokens, notifications'); });
afterAll(() => db.close());

describe('whose phone rings', () => {
  it('only the phone of the person the alert is for', async () => {
    await phone('asha', 'employee', 'phone-of-asha'); await phone('bilal', 'employee', 'phone-of-bilal'); await phone('ops', 'admin', 'phone-of-ops');
    await alert('asha', 'duty_change', 'New duty', 'Azure Bay, 07:00', { duty_id: 'd1' });
    const got = await claim();
    expect(got.map((g) => [g.token, g.app, g.channel, g.urgent])).toEqual([['phone-of-asha', 'employee', 'duties', false]]);
  });
  it('a phone that somebody else signs in on stops ringing for the first person', async () => {
    await phone('asha', 'employee', 'shared-phone'); await phone('bilal', 'employee', 'shared-phone');
    await alert('asha', 'duty_change', 'New duty', 'x'); await alert('bilal', 'duty_change', 'New duty', 'y');
    expect((await claim()).map((g) => g.body)).toEqual(['y']);
  });
  it('no alerts from before the phone signed in, none already read, none too old', async () => {
    await alert('asha', 'notice', 'Before', 'x');
    await phone('asha', 'employee', 'phone-of-asha');
    await alert('asha', 'notice', 'Read', 'x'); await alert('asha', 'notice', 'Old', 'x'); await alert('asha', 'notice', 'Now', 'x');
    await db.admin(`update notifications set read_at = now() where title = 'Read'`);
    await db.admin(`update push_tokens set created_at = now() - interval '2 days'`);
    await db.admin(`update notifications set created_at = now() - interval '3 days' where title = 'Before'`);
    await db.admin(`update notifications set created_at = now() - interval '7 hours' where title = 'Old'`);
    expect((await claim()).map((g) => g.title)).toEqual(['Now']);
  });
  it('stops after signing out and when the login is switched off', async () => {
    await phone('asha', 'employee', 'phone-of-asha'); await phone('bilal', 'employee', 'phone-of-bilal');
    await db.as(as('bilal'), 'select drop_push_token($1)', ['phone-of-asha']);   // not Bilal's to remove
    await db.as(as('bilal'), 'select drop_push_token($1)', ['phone-of-bilal']);
    await alert('asha', 'notice', 'A', 'x'); await alert('bilal', 'notice', 'B', 'x');
    expect((await db.admin('select count(*)::int as n from push_tokens')).rows[0].n).toBe(1);
    await db.admin('update profiles set active = false where id = $1', [id.asha]);
    expect(await claim()).toEqual([]);
    await db.admin('update profiles set active = true where id = $1', [id.asha]);
    expect((await claim()).map((g) => g.title)).toEqual(['A']);
  });
  it('people cannot read or send with it, and an office login does not fit the staff app', async () => {
    await phone('asha', 'employee', 'phone-of-asha');
    await expect(db.as(as('bilal'), 'select * from push_claim(10)')).rejects.toThrow(/permission denied/);
    await expect(db.as(as('owner'), 'select push_done(array[]::uuid[])')).rejects.toThrow(/permission denied/);
    await expect(db.as(as('bilal'), `insert into push_tokens (app, fcm_token) values ('employee', 'phone-of-somebody')`)).rejects.toThrow(/permission denied/);
    expect((await db.as(as('bilal'), 'select * from push_tokens')).rows).toEqual([]);
    await expect(phone('ops', 'employee', 'phone-of-ops')).rejects.toThrow(/does not belong/);
    await expect(phone('asha', 'admin', 'phone-of-asha')).rejects.toThrow(/does not belong/);
    await expect(db.as({ uid: null }, `select save_push_token('employee', 'phone-of-nobody')`)).rejects.toThrow(/permission denied/);
  });
});

describe('what a locked phone shows', () => {
  it('no amounts, no fine reasons, no private reports', async () => {
    await phone('asha', 'employee', 'phone-of-asha'); await phone('owner', 'admin', 'phone-of-owner');
    await alert('asha', 'payslip', 'Your December payslip', 'AED 2,140.00 paid. Tap to see each line.');
    await alert('asha', 'fine', 'Fine', 'AED 50.00: came late');
    await alert('asha', 'request_decided', 'Advance approved', 'AED 500.00 will be paid on Monday');
    await alert('owner', 'message', 'Private report', 'Asha sent you a private report');
    await alert('asha', 'message', 'Reply from the office', 'Please call us');
    const said = (await claim()).map((g) => g.body);
    expect(said.join(' ')).not.toMatch(/AED|late|Asha|\d/);
    expect(said).toContain('Please call us');
  });
  it('every kind of alert has a group the apps know, and urgent ones go first', async () => {
    await phone('asha', 'employee', 'phone-of-asha');
    for (const k of ['notice', 'payslip', 'document_expiry', 'request_decided', 'duty_change', 'cover_offer', 'something_new']) await alert('asha', k, k, 'x');
    const got = await claim();
    expect(got[0]!.kind).toBe('cover_offer');
    expect(got[0]!.keep_seconds).toBe(7200);
    const known = ALERT_CHANNELS.map((c) => c.id);
    expect(got.every((g) => known.includes(g.channel))).toBe(true);
    expect(new Set(got.map((g) => g.channel)).size).toBe(6);
  });
});

describe('the sender', () => {
  it('rings each phone once and tells the app what to open', async () => {
    await phone('asha', 'employee', 'phone-of-asha'); await phone('asha', 'employee', 'tablet-of-asha');
    await alert('asha', 'duty_change', 'New duty', 'Azure Bay, 07:00', { duty_id: 'd1' });
    const f = firebase();
    expect(await sendWaiting(store, account(), { http: f.http })).toEqual({ alerts: 1, phones: 2, dead: 0, failed: 0 });
    expect(await sendWaiting(store, account(), { http: f.http })).toMatchObject({ alerts: 0, phones: 0 });
    expect(f.rang.map((m) => m.token).sort()).toEqual(['phone-of-asha', 'tablet-of-asha']);
    const m = f.rang[0]!, inside = JSON.parse(m.data.body);
    expect(m.android).toEqual({ priority: 'HIGH', ttl: '43200s' });
    expect(m.data).toMatchObject({ title: 'New duty', message: 'Azure Bay, 07:00', channelId: 'duties' });
    expect(Object.values(m.data).every((v) => typeof v === 'string')).toBe(true);   // Firebase refuses anything else
    expect(alertScreen('employee', inside)).toEqual({ pathname: '/duty/d1' });
  });
  it('forgets phones that are gone, and tries again later when Firebase is busy', async () => {
    await phone('asha', 'employee', 'phone-that-is-gone'); await phone('bilal', 'employee', 'phone-that-waits');
    await alert('asha', 'notice', 'A', 'x'); await alert('bilal', 'notice', 'B', 'x');
    const busy = firebase({ 'phone-that-is-gone': { status: 404, code: 'UNREGISTERED' }, 'phone-that-waits': { status: 503, code: 'UNAVAILABLE' } });
    expect(await sendWaiting(store, account(), { http: busy.http })).toMatchObject({ alerts: 0, dead: 1, failed: 1 });
    expect((await db.admin('select fcm_token from push_tokens')).rows).toEqual([{ fcm_token: 'phone-that-waits' }]);
    expect(await claim()).toEqual([]);   // not again within 2 minutes
    await db.admin(`update notifications set push_claimed_at = now() - interval '3 minutes'`);
    const f = firebase();
    expect(await sendWaiting(store, account(), { http: f.http })).toMatchObject({ alerts: 1, phones: 1, failed: 0 });
    expect((await db.admin('select count(*)::int as n from notifications where sent_at is null')).rows[0].n).toBe(0);
  });
  it('stops with a clear reason when the service account is wrong, and loses nothing', async () => {
    await phone('asha', 'employee', 'phone-of-asha'); await alert('asha', 'notice', 'A', 'x');
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    await expect(sendWaiting(store, { ...account(), private_key: other }, { http: firebase().http })).rejects.toThrow(/did not accept the service account \(400 invalid_grant\)/);
    expect((await claim()).length).toBe(1);
  });
  it('1,000 staff at once', async () => {
    await db.admin(`insert into notifications (profile_id, kind, title, body) select $1, 'notice', 'n' || g, 'x' from generate_series(1, 1000) g`, [id.asha]);
    await db.admin(`insert into push_tokens (profile_id, app, fcm_token, created_at) values ($1, 'employee', 'phone-of-asha', now() - interval '1 hour')`, [id.asha]);
    const f = firebase();
    expect(await sendWaiting(store, account(), { http: f.http })).toEqual({ alerts: 1000, phones: 1000, dead: 0, failed: 0 });
    expect(new Set(f.rang.map((m) => m.data.tag)).size).toBe(1000);
  });
  it('knows its key', () => {
    expect(sameKey('abc', 'abc')).toBe(true);
    for (const [a, b] of [['abc', 'abd'], ['', 'abc'], ['abc', ''], ['abcabc', 'abc'], ['abc', 'abcabc']]) expect(sameKey(a!, b!)).toBe(false);
  });
});

describe('waking the sender', () => {
  const calls = async () => (await db.admin('select url, headers from net.calls')).rows;
  it('does nothing and breaks nothing when it is not set up', async () => {
    expect((await db.admin('select push_wake() as w')).rows[0].w).toBe(false);
    await alert('asha', 'notice', 'A', 'x');
    expect((await db.admin('select count(*)::int as n from notifications')).rows[0].n).toBe(1);
  });
  it('is called once for each saved change, and every minute only while something waits', async () => {
    // Stand-ins for Supabase's Vault and pg_net.
    await db.admin(`create schema vault; create table vault.decrypted_secrets (name text, decrypted_secret text);
      create schema net; create table net.calls (url text, headers jsonb);
      create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 5000) returns bigint language sql as $f$ insert into net.calls values (url, headers); select 1::bigint $f$;
      insert into pg_extension (oid, extname, extowner, extnamespace, extrelocatable, extversion) select 99999, 'pg_net', 10, oid, false, '0' from pg_namespace where nspname = 'net'`);
    try {
      await alert('asha', 'notice', 'A', 'x');
      expect(await calls()).toEqual([]);   // no address saved yet
      await db.admin(`insert into vault.decrypted_secrets values ('push_url', 'https://made-up.test/push'), ('push_key', 'a-long-made-up-key')`);
      await db.admin(`do $$ begin for i in 1..50 loop perform notify(array(select id from profiles), 'notice', 'n', 'x'); end loop; end $$`);
      expect(await calls()).toEqual([{ url: 'https://made-up.test/push', headers: { 'Content-Type': 'application/json', 'x-push-key': 'a-long-made-up-key' } }]);
      expect((await db.admin('select push_retry() as r')).rows[0].r).toBe(false);   // nobody has a phone yet
      await phone('asha', 'employee', 'phone-of-asha'); await alert('asha', 'notice', 'B', 'x');
      expect((await db.admin('select push_retry() as r')).rows[0].r).toBe(true);
      await db.admin('drop function net.http_post');
      await alert('asha', 'notice', 'C', 'x');   // the sender is broken: the alert is still saved
      expect((await db.admin(`select count(*)::int as n from notifications where title = 'C'`)).rows[0].n).toBe(1);
    } finally { await db.admin(`delete from pg_extension where extname = 'pg_net'`); }
  });
});
