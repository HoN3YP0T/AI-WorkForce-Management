'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  PROBLEM_LABELS, attendanceHotels, attendanceProblems, signOffAll,
  type AttendanceHotel, type AttendanceProblem, type AttendanceProblemKind,
} from '@workforce/api';
import { addDays, dubaiTime, dubaiToday, formatDate, minutesText } from '@workforce/validation';
import { CorrectTime, type Fixing } from '@/components/correct-time';
import { Pager } from '@/components/pager';
import { can, useProfile } from '@/components/session';
import { Person } from '@/components/person';
import { supabase } from '@/lib/supabase';

const KINDS: AttendanceProblemKind[] = ['not_arrived', 'no_clock_out', 'absent', 'late'];
const PAGE = 25;
const short = (d: string) => formatDate(d).replace(/ \d{4}$/, '');

/** Attendance at every hotel on one day: the duties that need someone first, then a line per hotel. */
export function AttendanceAll({ date, onHotel }: { date: string; onHotel: (id: string) => void }) {
  const p = useProfile();
  const fixer = can(p, 'owner', 'operations');
  const [hotels, setHotels] = useState<AttendanceHotel[] | null>(null);
  const [problems, setProblems] = useState<AttendanceProblem[]>([]);
  const [kind, setKind] = useState<AttendanceProblemKind | null>(null);
  const [page, setPage] = useState(0);
  const [fixing, setFixing] = useState<Fixing | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; error?: string; left?: string[] }>({});
  const yesterday = addDays(dubaiToday(), -1);

  const load = useCallback(async () => {
    const db = supabase();
    const [h, x] = await Promise.all([attendanceHotels(db, date), attendanceProblems(db, date)]);
    setHotels(h);
    setProblems(x);
  }, [date]);
  useEffect(() => {
    setHotels(null);
    setPage(0);
    load().catch((e) => setMsg({ error: e.message }));
    const t = setInterval(() => load().catch(() => {}), 60_000);
    return () => clearInterval(t);
  }, [load]);

  const count = useMemo(() => Object.fromEntries(KINDS.map((k) => [k, problems.filter((x) => x.problem === k).length])) as Record<AttendanceProblemKind, number>, [problems]);
  if (!hotels) return msg.error ? <p className="error">⚠ {msg.error}</p> : <p className="muted">Loading</p>;

  const sum = (k: 'duties' | 'clocked_in' | 'start_later') => hotels.reduce((a, h) => a + h[k], 0);
  const view = kind ?? KINDS.find((k) => count[k] > 0) ?? 'not_arrived';
  const list = problems.filter((x) => x.problem === view);
  const working = hotels.filter((h) => h.duties > 0);
  const unsigned = hotels.filter((h) => !h.signed_to || h.signed_to < yesterday);
  const bad = (h: AttendanceHotel) => h.not_arrived + h.no_clock_out + h.absent;
  const lines = [...working].sort((a, b) => bad(b) - bad(a) || a.hotel_name.localeCompare(b.hotel_name));

  const signAll = async () => {
    if (!window.confirm(`Sign off attendance up to ${formatDate(yesterday)} at every hotel that is ready? After this, those days can no longer be corrected here.`)) return;
    setBusy(true);
    setMsg({});
    try {
      const r = await signOffAll(supabase(), yesterday);
      setMsg({ ok: `Signed off ${r.done} ${r.done === 1 ? 'hotel' : 'hotels'} up to ${short(yesterday)}.`, left: r.left.map((x) => `${x.hotel}: ${x.reason}`) });
      await load();
    } catch (e) { setMsg({ error: (e as Error).message }); } finally { setBusy(false); }
  };

  return (
    <>
      <div className="stats">
        <div className="stat dark"><div className="label">Clocked in</div><div className="big">{sum('clocked_in').toLocaleString('en-US')} <small>of {sum('duties').toLocaleString('en-US')}</small></div><div className="sub">{count.late} late</div></div>
        <div className={`stat ${count.not_arrived ? 'bad' : 'good'}`}><div className="label">Not arrived</div><div className="big">{count.not_arrived}</div><div className="sub">{count.absent ? `${count.absent} absent` : 'After the start time'}</div></div>
        <div className="stat"><div className="label">Start later</div><div className="big">{sum('start_later')}</div><div className="sub">Duty not started yet</div></div>
        <div className="stat violet">
          <div className="label">Signed off up to yesterday</div>
          <div className="big">{hotels.length - unsigned.length} <small>of {hotels.length}</small></div>
          {fixer && unsigned.length > 0 && <button className="btn quiet" disabled={busy} onClick={signAll}>{busy ? 'Signing off…' : `Sign off ${unsigned.length} hotels`}</button>}
        </div>
      </div>

      {msg.error && <p className="error" role="alert">⚠ {msg.error}</p>}
      {msg.ok && <p className="ok" role="status">✓ {msg.ok}</p>}
      {!!msg.left?.length && (
        <div className="card" style={{ marginBottom: 20 }}>
          <b className="warn">{msg.left.length} {msg.left.length === 1 ? 'hotel is' : 'hotels are'} not signed off:</b>
          <ul>{msg.left.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
      )}

      <div className="pickrow" style={{ marginBottom: 16 }}>
        {KINDS.map((k) => <button key={k} className={k === view ? 'on' : ''} onClick={() => { setKind(k); setPage(0); }}>{PROBLEM_LABELS[k]} ({count[k]})</button>)}
      </div>
      <div className="card table-card scroll" style={{ marginBottom: 28 }}>
        <table className="list">
          <thead><tr><th>Name</th><th>Hotel</th><th>Duty</th><th>{view === 'late' || view === 'no_clock_out' ? 'Clock in' : 'Phone'}</th><th /></tr></thead>
          <tbody>
            {list.slice(page * PAGE, (page + 1) * PAGE).map((x) => (
              <tr key={x.duty_id}>
                <td><Person name={x.full_name} href={`/staff/${x.employee_id}`}>{x.job_role}, ID {x.staff_no}</Person></td>
                <td><button className="linklike" onClick={() => onHotel(x.hotel_id)}>{x.hotel_short}</button></td>
                <td>{dubaiTime(x.starts_at)} to {dubaiTime(x.ends_at)}</td>
                <td>{view === 'late' || view === 'no_clock_out'
                  ? <>{x.clock_in_at ? dubaiTime(x.clock_in_at) : '—'}{view === 'late' && <span className="warn"> {minutesText(x.late_minutes)} late</span>}</>
                  : <a href={`tel:${x.phone.replace(/\s/g, '')}`}>{x.phone}</a>}</td>
                <td className="num">
                  {fixer && !x.locked && view !== 'late' && (
                    <button className="btn quiet" style={{ minHeight: 40, padding: '0 14px' }}
                      onClick={() => setFixing({ duty: x, field: view === 'no_clock_out' ? 'clock_out_at' : 'clock_in_at' })}>
                      {view === 'no_clock_out' ? 'Add clock-out' : 'Add clock-in'}
                    </button>
                  )}
                  {x.locked && <span className="muted">Signed off</span>}
                </td>
              </tr>
            ))}
            {list.length === 0 && <tr><td colSpan={5} className="muted">{view === 'not_arrived' ? 'Everyone due so far has clocked in.' : 'Nobody on this day.'}</td></tr>}
          </tbody>
        </table>
        <Pager page={page} size={PAGE} total={list.length} onPage={setPage} />
      </div>

      <div className="card table-card scroll">
        <table className="list tight">
          <thead><tr><th>Hotel</th><th className="num">Clocked in</th><th className="num">Start later</th><th className="num">Not arrived</th><th className="num">Absent</th><th className="num">No clock-out</th><th>Signed off</th></tr></thead>
          <tbody>
            {lines.map((h) => (
              <tr key={h.hotel_id}>
                <td><button className="linklike" onClick={() => onHotel(h.hotel_id)}>{h.hotel_name}</button></td>
                <td className="num">{h.clocked_in} of {h.duties}</td>
                <td className="num">{h.start_later}</td>
                <td className={`num${h.not_arrived ? ' warn' : ''}`}>{h.not_arrived}</td>
                <td className={`num${h.absent ? ' warn' : ''}`}>{h.absent}</td>
                <td className={`num${h.no_clock_out ? ' warn' : ''}`}>{h.no_clock_out}</td>
                <td>{h.signed_to ? `Up to ${short(h.signed_to)}` : 'Not yet'}</td>
              </tr>
            ))}
            {lines.length === 0 && <tr><td colSpan={7} className="muted">No duties sent for this day.</td></tr>}
          </tbody>
        </table>
      </div>

      {fixing && <CorrectTime fixing={fixing} onClose={() => setFixing(null)} onError={(error) => setMsg({ error })}
        onDone={() => { setMsg({ ok: 'Corrected. The reason is kept in the change history.' }); load().catch(() => {}); }} />}
    </>
  );
}
