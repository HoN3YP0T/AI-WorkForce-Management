import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALERT_CHANNELS, alertScreen, type AlertApp } from '../src/alerts';

const root = join(__dirname, '../../..');
const sql = readdirSync(join(root, 'supabase/migrations')).map((f) => readFileSync(join(root, 'supabase/migrations', f), 'utf8')).join('\n');
const PAYLOAD = { duty_id: 'x1', thread_id: 'x1', line_id: 'x1', week_start: '2026-12-28' };
/** Alerts that say everything themselves, so they open the list of alerts. */
const NO_SCREEN = ['message_group'];

/** The file expo-router shows for an address. */
function screenFile(app: AlertApp, path: string) {
  const dir = join(root, 'apps', app, 'app/(app)'), name = path === '/' ? 'index' : path.slice(1).replace(/\/x1$/, '/[id]');
  return [join(dir, `${name}.tsx`), join(dir, '(tabs)', `${name}.tsx`), join(dir, name, 'index.tsx')].find((f) => existsSync(f));
}

/** The second value given to a function, from the text after its opening bracket. */
function second(text: string) {
  let depth = 0, quoted = false, from = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'") quoted = !quoted;
    if (quoted) continue;
    if (c === '(' || c === '[') depth++;
    if (c === ')' || c === ']') depth--;
    if (depth < 0) break;
    if (c === ',' && depth === 0) { if (from >= 0) return text.slice(from, i).trim(); from = i + 1; }
  }
  return '';
}

describe('a pressed alert', () => {
  const office = ['no_show', 'duty_report', 'cover_found', 'shift_check', 'empty_post', 'next_week', 'open_shift', 'request_new', 'letter_request', 'message', 'document_expiry', 'document_update'];
  const staff = ['are_you_coming', 'cover_offer', 'duty_change', 'roster', 'duty_reminder', 'extra_shifts', 'request_decided', 'letter_answer', 'message', 'message_group', 'notice', 'commendation', 'payslip', 'fine', 'document_expiry', 'document_update'];
  it.each([...office.map((k) => ['admin', k] as const), ...staff.map((k) => ['employee', k] as const)])('%s app, %s: opens a screen that is there', (app, kind) => {
    for (const payload of [PAYLOAD, {}, null]) {
      const to = alertScreen(app, { kind, title: 'x', payload });
      if (NO_SCREEN.includes(kind)) expect(to).toBeNull();
      else expect(screenFile(app, to!.pathname), to!.pathname).toBeTruthy();
    }
  });
  it('every kind the program sends is known here', () => {
    const sent = new Set(sql.split('public.notify(').slice(1).map((x) => /^'([a-z_]+)'$/.exec(second(x))?.[1]).filter((k) => k !== undefined));
    expect(sent.size).toBeGreaterThan(15);
    expect([...sent].filter((k) => ![...office, ...staff].includes(k))).toEqual([]);
  });
  it('small differences: a cancelled duty, a shift request, the owner', () => {
    expect(alertScreen('employee', { kind: 'duty_change', title: 'Duty cancelled', payload: PAYLOAD })?.pathname).toBe('/duties');
    expect(alertScreen('employee', { kind: 'request_decided', payload: { claim_id: 'c' } })?.pathname).toBe('/extra-shifts');
    expect(alertScreen('employee', { kind: 'message', title: 'Reply from the owner' })?.params).toEqual({ kind: 'private_owner' });
    expect(alertScreen('admin', { kind: 'something_new' })).toBeNull();
  });
  it('the groups are the ones the server uses', () => {
    const body = /function public\.push_channel[\s\S]*?\$\$([\s\S]*?)\$\$/.exec(sql)![1]!;
    expect([...body.matchAll(/(?:then|else) '([a-z]+)'/g)].map((m) => m[1]).sort()).toEqual(ALERT_CHANNELS.map((c) => c.id).sort());
  });
});
