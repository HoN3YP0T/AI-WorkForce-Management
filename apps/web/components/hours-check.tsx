'use client';
import { useCallback, useEffect, useState } from 'react';
import { hoursCheck, signOffAll, usePlannedEnd as setPlannedEnd, type HoursCheck as Data, type HoursItem } from '@workforce/api';
import { WEEKDAY_SHORT, addDays, dubaiTime, dubaiToday, formatDate, isoWeekday } from '@workforce/validation';
import { ask } from '@/components/ask';
import { CorrectTime, type Fixing } from '@/components/correct-time';
import { Person } from '@/components/person';
import { can, useProfile } from '@/components/session';
import { supabase } from '@/lib/supabase';

const n = (x: number) => x.toLocaleString('en-US');
const day = (d: string) => `${WEEKDAY_SHORT[isoWeekday(d) - 1]} ${formatDate(d).replace(/ \d{4}$/, '')}`;
const SHOW = 8;

/** Everyone's hours up to yesterday: how many are right, the few that are not, and one button to sign off. */
export function HoursCheck({ onDone }: { onDone: () => void }) {
  const p = useProfile();
  const fixer = can(p, 'owner', 'operations');
  const [c, setC] = useState<Data | null>(null);
  const [fixing, setFixing] = useState<Fixing | null>(null);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  const load = useCallback(() => hoursCheck(supabase()).then(setC), []);
  useEffect(() => { load().catch((e) => setMsg({ error: e.message })); }, [load]);
  if (!c) return msg.error ? <p className="error">⚠ {msg.error}</p> : null;

  const act = async (label: string, fn: () => Promise<string>) => {
    setBusy(label); setMsg({});
    try { const ok = await fn(); setMsg({ ok }); await load(); onDone(); } catch (e) { setMsg({ error: e instanceof Error ? e.message : String(e) }); }
    setBusy(null);
  };
  const to = formatDate(c.to).replace(/ \d{4}$/, '');
  const open = c.no_clock_out;
  const list = all ? open : open.slice(0, SHOW);
  if (c.duties === 0) return msg.ok || msg.error
    ? <section className="card hours" style={{ marginBottom: 24 }}>{msg.ok ? <p className="ok" role="status">✓ {msg.ok}</p> : <p className="error" role="alert">⚠ {msg.error}</p>}</section>
    : <p className="muted" style={{ marginTop: 0 }}>✓ Everyone&apos;s hours are signed off up to {to}.</p>;

  return (
    <section className="card hours" style={{ marginBottom: 24 }}>
      <div className="top">
        <div>
          <h2>Hours up to {to}</h2>
          <p><b>{n(c.right)}</b> of {n(c.duties)} shifts are right, for {n(c.people)} people since {c.from ? formatDate(c.from).replace(/ \d{4}$/, '') : ''}.
            {open.length > 0 && <> <b className="warn">{n(open.length)} {open.length === 1 ? 'person' : 'people'} forgot to clock out.</b></>}
            {c.absent.length > 0 && <span className="muted"> {n(c.absent.length)} did not come and are not paid for that day.</span>}</p>
        </div>
        {fixer && (
          <button className="btn primary" disabled={!!busy || open.length > 0} onClick={async () => {
            if (!(await ask(`Sign off the hours of ${n(c.people)} people up to ${to}? After this, those days can no longer be corrected here.`, 'Sign off'))) return;
            act('sign', async () => {
              const r = await signOffAll(supabase(), c.to);
              if (r.left.length) throw new Error(`Not ready: ${r.left.map((x) => `${x.hotel} (${x.reason})`).join('; ')}`);
              return `Hours are signed off up to ${to} for all ${n(c.people)} people.`;
            });
          }}>{busy === 'sign' ? 'Signing off…' : open.length ? `Fix ${n(open.length)} first` : 'Sign off everyone'}</button>
        )}
      </div>
      {msg.error && <p className="error" role="alert">⚠ {msg.error}</p>}
      {msg.ok && <p className="ok" role="status">✓ {msg.ok}</p>}
      {open.length > 0 && (
        <>
          <ul className="fixlist">
            {list.map((x) => <Row key={x.duty_id} x={x} fixer={fixer} onFix={() => setFixing({ duty: x, field: 'clock_out_at' })} />)}
          </ul>
          <div className="row">
            {fixer && <button className="btn dark" disabled={!!busy} onClick={() => act('planned', async () => {
              const r = await setPlannedEnd(supabase(), open.map((x) => x.duty_id));
              if (r.failed.length) throw new Error(`${r.done} done. ${r.failed.map((f) => `${f.name}: ${f.reason}`).join('; ')}`);
              return `Used the planned end time for ${r.done} ${r.done === 1 ? 'person' : 'people'}.`;
            })}>{busy === 'planned' ? 'Working…' : open.length === 1 ? 'Use the planned end time' : `Use the planned end time for all ${n(open.length)}`}</button>}
            {open.length > SHOW && <button className="btn quiet" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${n(open.length)}`}</button>}
          </div>
        </>
      )}
      {fixing && <CorrectTime fixing={fixing} onClose={() => setFixing(null)} onError={(error) => setMsg({ error })}
        onDone={() => { setMsg({ ok: 'Corrected. The reason is kept in the change history.' }); load().catch(() => {}); onDone(); }} />}
    </section>
  );
}

function Row({ x, fixer, onFix }: { x: HoursItem; fixer: boolean; onFix: () => void }) {
  return (
    <li>
      <Person name={x.full_name} href={`/staff/${x.employee_id}`}>{x.hotel}, {day(x.work_date)}</Person>
      <span className="muted">In at {x.clock_in_at ? dubaiTime(x.clock_in_at) : '—'}, planned end {dubaiTime(x.ends_at)}{x.ends_at.slice(0, 10) !== x.starts_at.slice(0, 10) && x.work_date < dubaiToday() ? ` on ${day(addDays(x.work_date, 1))}` : ''}</span>
      {fixer && <button className="btn quiet" onClick={onFix}>Other time</button>}
    </li>
  );
}
