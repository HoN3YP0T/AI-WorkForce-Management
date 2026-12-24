'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import {
  autoPick, listHotels, listShifts, quickAssign, quickStaffJobs, quickStaffPeople,
  type Hotel, type QuickAssignResult, type QuickJob, type QuickPerson, type ShiftTemplate,
} from '@workforce/api';
import { WEEKDAY_SHORT, addDays, dubaiToday, isoWeekday } from '@workforce/validation';
import { can, useProfile } from '@/components/session';
import { supabase } from '@/lib/supabase';

const initials = (n: string) => n.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();
const dayLabel = (d: string, today: string) =>
  d === today ? 'Today' : d === addDays(today, 1) ? 'Tomorrow' : `${WEEKDAY_SHORT[isoWeekday(d) - 1]} ${Number(d.slice(8))}`;

/** Quick staffing: a hotel, days and a shift; how many of each job; the best free people ticked; one click gives the duties. */
function QuickInner() {
  const p = useProfile();
  const params = useSearchParams();
  const today = dubaiToday();
  const days14 = useMemo(() => Array.from({ length: 14 }, (_, i) => addDays(today, i)), [today]);
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [shifts, setShifts] = useState<ShiftTemplate[]>([]);
  const [hotelId, setHotelId] = useState<string | null>(params.get('hotel'));
  const [dates, setDates] = useState<string[]>([addDays(today, 1)]);
  const [shiftId, setShiftId] = useState<string | null>(null);
  const [jobs, setJobs] = useState<QuickJob[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [people, setPeople] = useState<Record<string, QuickPerson[]> | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [send, setSend] = useState(true);
  const [result, setResult] = useState<QuickAssignResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const db = supabase();
    Promise.all([listHotels(db, { activeOnly: true }), listShifts(db)]).then(([h, sh]) => {
      setHotels(h);
      setShifts(sh);
      setHotelId((c) => c ?? h[0]?.id ?? null);
    }).catch((e) => setError(e.message));
  }, []);
  const hotelShifts = shifts.filter((x) => !x.hotel_id || x.hotel_id === hotelId);
  const shift = hotelShifts.find((x) => x.id === shiftId) ?? null;
  useEffect(() => { if (!shift && hotelShifts[0]) setShiftId(hotelShifts[0].id); }, [hotelId, shifts.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const sorted = [...dates].sort();
  const key = sorted.join(',');
  useEffect(() => {
    if (!hotelId) return;
    setJobs(null);
    setPeople(null);
    quickStaffJobs(supabase(), hotelId, sorted).then((j) => {
      setJobs(j);
      setCounts(Object.fromEntries(j.map((x) => [x.job_role_id, Math.min(Math.ceil(x.empty_places / Math.max(1, sorted.length)), x.free_staff)])));
    }).catch((e) => setError(e.message));
  }, [hotelId, key]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!can(p, 'owner', 'operations')) return <p className="error">Only the owner or operations can give duties.</p>;
  const hotel = hotels.find((h) => h.id === hotelId);
  const chosen = (jobs ?? []).filter((j) => (counts[j.job_role_id] ?? 0) > 0);
  const total = chosen.reduce((a, j) => a + (counts[j.job_role_id] ?? 0), 0);
  const toggleDay = (d: string) => { setPeople(null); setDates((x) => (x.includes(d) ? (x.length > 1 ? x.filter((y) => y !== d) : x) : [...x, d])); };
  const setCount = (j: QuickJob, v: number) => { setPeople(null); setCounts((c) => ({ ...c, [j.job_role_id]: Math.max(0, Math.min(v, j.free_staff)) })); };

  const find = async () => {
    if (!hotelId || !shiftId) return;
    setBusy(true);
    setError(null);
    try {
      const db = supabase();
      const lists = await Promise.all(chosen.map((j) => quickStaffPeople(db, { hotelId, shiftId, dates: sorted, jobRoleId: j.job_role_id, limit: (counts[j.job_role_id] ?? 0) + 6 })));
      const map: Record<string, QuickPerson[]> = {};
      const pick = new Set<string>();
      chosen.forEach((j, i) => { map[j.job_role_id] = lists[i]!; autoPick(lists[i]!, counts[j.job_role_id] ?? 0).forEach((id) => pick.add(id)); });
      setPeople(map);
      setPicked(pick);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const assign = async () => {
    if (!hotelId || !shiftId) return;
    setBusy(true);
    setError(null);
    try { setResult(await quickAssign(supabase(), { hotelId, shiftId, dates: sorted, employeeIds: [...picked], send })); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };

  const daysText = sorted.length === 1 ? dayLabel(sorted[0]!, today) : `${sorted.length} days, ${dayLabel(sorted[0]!, today)} to ${dayLabel(sorted[sorted.length - 1]!, today)}`;

  if (result) {
    return (
      <div style={{ maxWidth: 760 }}>
        <div className="head"><div><p style={{ margin: 0 }}><Link href="/roster">Roster</Link></p><h1>{`${result.done} ${result.done === 1 ? 'duty' : 'duties'} ${result.sent ? 'sent' : 'saved as drafts'}`}</h1>
          <p>{`${hotel?.name} · ${daysText} · ${shift?.name}`}</p></div></div>
        {result.failed.length > 0 && (
          <div className="card" style={{ marginBottom: 16 }}>
            <h2 className="warn">{`${result.failed.length} not given`}</h2>
            <ul>{result.failed.map((f, i) => <li key={i}>{`${f.name}, ${f.date ? dayLabel(f.date, today) : ''}: ${f.reason}`}</li>)}</ul>
          </div>
        )}
        <p className="muted">{result.sent ? 'Staff see their new duties in MyWorkforce now.' : 'Send them from the roster when you are ready.'}</p>
        <div className="row">
          <button className="btn dark" onClick={() => { setResult(null); setPeople(null); setPicked(new Set()); }}>Staff another hotel</button>
          <Link className="btn plain" href={`/roster?hotel=${hotelId}&week=${sorted[0]}`}>See the roster</Link>
        </div>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 1080 }}>
      <div className="head">
        <div>
          <p style={{ margin: 0 }}><Link href="/roster">Roster</Link></p>
          <h1>Staff a hotel</h1>
          <p>Set how many of each job. The best free people are ticked for you.</p>
        </div>
      </div>
      <div className="quick">
        <div className="card">
          <h2>Hotel</h2>
          <div className="pickrow">
            {hotels.map((h) => <button key={h.id} className={h.id === hotelId ? 'on' : ''} aria-pressed={h.id === hotelId} onClick={() => setHotelId(h.id)}>{h.short_name}</button>)}
          </div>
          <h2 className="row" style={{ justifyContent: 'space-between', marginTop: 18 }}>Which days
            <button className="linklike" onClick={() => { setPeople(null); setDates(Array.from({ length: 7 }, (_, i) => addDays(today, i + 1))); }}>Whole week</button></h2>
          <div className="pickrow">
            {days14.map((d) => <button key={d} className={dates.includes(d) ? 'on' : ''} aria-pressed={dates.includes(d)} onClick={() => toggleDay(d)}>{dayLabel(d, today)}</button>)}
          </div>
          <h2 style={{ marginTop: 18 }}>Which shift</h2>
          <div className="pickrow">
            {hotelShifts.map((x) => <button key={x.id} className={x.id === shiftId ? 'on lime' : ''} aria-pressed={x.id === shiftId} onClick={() => { setShiftId(x.id); setPeople(null); }}>
              {x.name} <span className="muted small">{x.start_time.slice(0, 5)}–{x.end_time.slice(0, 5)}</span></button>)}
          </div>
          <h2 style={{ marginTop: 18 }}>How many people</h2>
          {!jobs ? <p className="muted">Loading</p> : (
            <table className="list">
              <tbody>
                {jobs.map((j) => {
                  const n = counts[j.job_role_id] ?? 0;
                  return (
                    <tr key={j.job_role_id}>
                      <td><b>{j.job_role}</b><div className="muted small">{`${j.free_staff} free${j.empty_places ? ` · ${j.empty_places} empty here` : ''}`}</div></td>
                      <td className="num" style={{ whiteSpace: 'nowrap' }}>
                        <button className="btn quiet stepper" aria-label={`One less ${j.job_role}`} onClick={() => setCount(j, n - 1)}>−</button>
                        <b style={{ display: 'inline-block', width: 40, textAlign: 'center', fontSize: 20 }}>{n}</b>
                        <button className="btn dark stepper" aria-label={`One more ${j.job_role}`} onClick={() => setCount(j, n + 1)}>+</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          <button className="btn dark" style={{ width: '100%', marginTop: 16 }} disabled={busy || total === 0 || !shiftId} onClick={find}>
            {`Find ${total} ${total === 1 ? 'person' : 'people'}`}
          </button>
        </div>

        <div>
          {!people ? (
            <div className="card"><p className="muted">Set the numbers, then press Find. People show here.</p></div>
          ) : (
            <>
              <p className="ok" style={{ marginTop: 0 }}>Best matches are ticked: right job, free on these days, under 48 hours, papers valid.</p>
              {chosen.map((j) => {
                const need = counts[j.job_role_id] ?? 0;
                const list = people[j.job_role_id] ?? [];
                const got = list.filter((x) => picked.has(x.employee_id)).length;
                return (
                  <div className="card" key={j.job_role_id} style={{ marginBottom: 14 }}>
                    <h2 className="row" style={{ justifyContent: 'space-between' }}>{`${j.job_role} · ${need} needed`}
                      <span className={`badge ${got >= need ? 'good' : 'bad'}`}>{`${got} of ${need} picked`}</span></h2>
                    {list.map((x) => {
                      const on = picked.has(x.employee_id);
                      const warn = x.problems.length > 0 || !x.free_all_days;
                      return (
                        <label key={x.employee_id} className={`pick${x.blocked ? ' blocked' : ''}`}>
                          <input type="checkbox" checked={on} disabled={x.blocked}
                            onChange={() => setPicked((s) => { const n = new Set(s); if (n.has(x.employee_id)) n.delete(x.employee_id); else n.add(x.employee_id); return n; })} />
                          <span className="av">{initials(x.full_name)}</span>
                          <span style={{ flex: 1 }}><b>{x.full_name}</b>
                            <span className={warn ? 'warn small' : 'muted small'} style={{ display: 'block' }}>
                              {(!x.free_all_days && !x.problems.length ? 'Already works one of these days' : x.reason) + ` · ${Math.round(x.week_minutes / 60)} h this week`}</span></span>
                        </label>
                      );
                    })}
                    {list.length === 0 && <p className="muted">Nobody with this job is free.</p>}
                  </div>
                );
              })}
              <div className="card row" style={{ justifyContent: 'space-between' }}>
                <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={send} onChange={(e) => setSend(e.target.checked)} /> Send to staff now</label>
                <button className="btn primary" disabled={busy || picked.size === 0} onClick={assign}>
                  {`Assign ${picked.size * sorted.length} ${picked.size * sorted.length === 1 ? 'duty' : 'duties'}`}
                </button>
              </div>
            </>
          )}
          {error && <p className="error" role="alert">⚠ {error}</p>}
        </div>
      </div>
    </div>
  );
}

export default function QuickPage() {
  return <Suspense fallback={<p className="muted">Loading</p>}><QuickInner /></Suspense>;
}
