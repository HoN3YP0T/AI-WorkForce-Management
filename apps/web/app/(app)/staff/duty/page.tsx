'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  giveDuties, giveGroup, giveWhy, notReached, listHotels, listShifts, openPosts,
  type GivePerson, type GiveResult, type GiveWork, type Hotel, type OpenPost, type ShiftTemplate,
} from '@workforce/api';
import { WEEKDAY_SHORT, addDays, dubaiTime, dubaiToday, isoWeekday } from '@workforce/validation';
import { HotelPick } from '@/components/hotel-pick';
import { Av } from '@/components/person';
import { can, useProfile } from '@/components/session';
import { Field } from '@/components/ui';
import { loadPicked } from '@/lib/picked';
import { supabase } from '@/lib/supabase';

const SHOWN = 40;
const OWN = 'own';
const hhmm = (t: string) => t.slice(0, 5);
const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const dayLabel = (d: string, today: string) =>
  d === today ? 'Today' : d === addDays(today, 1) ? 'Tomorrow' : `${WEEKDAY_SHORT[isoWeekday(d) - 1]} ${Number(d.slice(8))}`;

/** The staff picked on the Staff page all get the same duty. Every choice is checked first, so it shows who can take it before anything is saved. */
function DutyInner() {
  const p = useProfile();
  const params = useSearchParams();
  const today = dubaiToday();
  const days14 = useMemo(() => Array.from({ length: 14 }, (_, i) => addDays(today, i)), [today]);
  const ids = useMemo(() => loadPicked(), []);
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [shifts, setShifts] = useState<ShiftTemplate[]>([]);
  const [hotelId, setHotelId] = useState<string | null>(null);
  const [dates, setDates] = useState<string[]>([days14.find((d) => d === params.get('day')) ?? addDays(today, 1)]);
  const [shiftId, setShiftId] = useState<string | null>(null);
  const [own, setOwn] = useState({ start: '07:00', end: '16:00', brk: '60' });
  const [more, setMore] = useState({ area: '', pickup_time: '', pickup_place: '', uniform: '' });
  const [empty, setEmpty] = useState<OpenPost[]>([]);
  const [move, setMove] = useState(false);
  const [reason, setReason] = useState('');
  const [send, setSend] = useState(true);
  const [plan, setPlan] = useState<GiveResult | null>(null);
  const [checked, setChecked] = useState<number | null>(null); // how many are checked so far; null when no check is running
  const [out, setOut] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<GiveResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const turn = useRef(0);

  useEffect(() => {
    const db = supabase();
    Promise.all([listHotels(db, { activeOnly: true }), listShifts(db)]).then(([h, s]) => { setHotels(h); setShifts(s); }).catch((e) => setError(e.message));
  }, []);

  const hotelShifts = shifts.filter((x) => !x.hotel_id || x.hotel_id === hotelId);
  const shift = hotelShifts.find((x) => x.id === shiftId) ?? null;
  const time = /^\d\d:\d\d$/;
  const work: GiveWork | null = shift ? { shift: shift.id }
    : shiftId === OWN && time.test(own.start) && time.test(own.end) && own.start !== own.end ? { start: own.start, end: own.end, break: Number(own.brk) || 0 } : null;
  const sorted = [...dates].sort();
  const overLimit = reason.trim().length >= 5 ? reason.trim() : '';
  const ready = !!hotelId && !!work && ids.length > 0;
  const key = JSON.stringify([hotelId, sorted, work, move, overLimit]);

  // Look again after every choice. An older check stops as soon as a newer one starts.
  useEffect(() => {
    const n = ++turn.current;
    if (!ready || result) return;
    setChecked(0);
    const t = setTimeout(async () => {
      try {
        const r = await giveDuties(supabase(), { employeeIds: ids, hotelId: hotelId!, dates: sorted, work: work!, send, move, reason: overLimit },
          { check: true, onProgress: (x) => { if (n === turn.current) setChecked(x); }, stop: () => n !== turn.current });
        if (n === turn.current) { setPlan(r); setError(null); setChecked(null); }
      } catch (e) { if (n === turn.current) { setPlan(null); setError(e instanceof Error ? e.message : String(e)); setChecked(null); } }
    }, 300);
    return () => clearTimeout(t);
  }, [key, ready, result]); // eslint-disable-line react-hooks/exhaustive-deps

  // The places this hotel still has empty for this shift, so the office sees how many it needs.
  useEffect(() => {
    setEmpty([]);
    if (!hotelId) return;
    let stale = false;
    openPosts(supabase(), sorted[0]!, sorted[sorted.length - 1]!, hotelId).then((x) => { if (!stale) setEmpty(x); }).catch(() => {});
    return () => { stale = true; };
  }, [hotelId, sorted.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!can(p, 'owner', 'operations')) return <p className="error">Only the owner or operations can give duties.</p>;
  if (!ids.length) {
    return (
      <div className="card" style={{ maxWidth: 620 }}>
        <h1>Give a duty</h1>
        <p className="muted">Pick the people first: tick them on the Staff page, then press Give a duty.</p>
        <Link className="btn primary" href="/staff">Go to Staff</Link>
      </div>
    );
  }

  const hotel = hotels.find((h) => h.id === hotelId);
  const daysText = sorted.length === 1 ? dayLabel(sorted[0]!, today) : `${sorted.length} days, ${dayLabel(sorted[0]!, today)} to ${dayLabel(sorted[sorted.length - 1]!, today)}`;
  const hours = shift ? `${shift.name}, ${hhmm(shift.start_time)} to ${hhmm(shift.end_time)}` : `${own.start} to ${own.end}`;
  const needs = shift ? Object.entries(empty.filter((x) => x.missing > 0 && dates.includes(x.work_date) && dubaiTime(x.starts_at) === hhmm(shift.start_time) && dubaiTime(x.ends_at) === hhmm(shift.end_time))
    .reduce<Record<string, number>>((a, x) => ({ ...a, [x.job_role]: (a[x.job_role] ?? 0) + x.missing }), {})) : [];
  const toggleDay = (d: string) => setDates((x) => (x.includes(d) ? (x.length > 1 ? x.filter((y) => y !== d) : x) : [...x, d]));

  const people = plan?.people ?? [];
  const group = (g: ReturnType<typeof giveGroup>) => people.filter((x) => giveGroup(x) === g);
  const readyOnes = group('ready'), busyOnes = group('busy'), limitOnes = group('limit'), blockedOnes = group('blocked');
  const going = readyOnes.filter((x) => !out.has(x.employee_id));
  const duties = going.reduce((a, x) => a + x.given.length, 0);
  const movable = people.filter((x) => x.moved > 0 || x.failed.some((f) => f.can_move)).length;
  const limited = people.filter((x) => x.failed.some((f) => f.kind === 'limit')).length;

  const give = async () => {
    if (!hotelId || !work) return;
    setBusy(true);
    setChecked(0);
    setError(null);
    try {
      const r = await giveDuties(supabase(), { employeeIds: going.map((x) => x.employee_id), hotelId, dates: sorted, work: { ...work, ...more }, send, move, reason: overLimit }, { onProgress: setChecked });
      setResult(r);
      window.scrollTo({ top: 0 });
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); setChecked(null); }
  };

  if (result) {
    const missed = result.people.filter((x) => x.failed.length);
    const got = result.people.filter((x) => x.given.length).length - result.no_login.length, quiet = notReached([result]);
    return (
      <div style={{ maxWidth: 760 }}>
        <div className="head"><div>
          <p style={{ margin: 0 }}><Link href="/staff">Staff</Link></p>
          <h1>{`${plural(result.duties, 'duty', 'duties')} ${result.sent ? 'sent' : 'saved as drafts'}`}</h1>
          <p>{`${hotel?.name}, ${daysText}, ${hours}`}</p>
        </div></div>
        <div className="card">
          {result.sent ? got > 0 && <p className="ok">{`✓ ${plural(got, 'person gets', 'people get')} an alert in MyWorkforce now.`}</p> : <p className="ok">✓ Send them from the roster when you are ready.</p>}
          {quiet && <p className="warn">{`⚠ ${quiet}`}</p>}
          {result.moved > 0 && <p className="muted">{`${plural(result.moved, 'duty was', 'duties were')} moved here. ${result.moved === 1 ? 'The old place is empty now and shows' : 'The old places are empty now and show'} on the roster.`}</p>}
          {missed.length > 0 && (
            <>
              <h2 className="warn">{`${plural(missed.length, 'person did', 'people did')} not get every day`}</h2>
              <ul>{missed.slice(0, SHOWN).map((x) => <li key={x.employee_id}>{`${x.full_name}: ${giveWhy(x)}`}</li>)}</ul>
              {missed.length > SHOWN && <p className="muted">{`And ${missed.length - SHOWN} more.`}</p>}
            </>
          )}
          <div className="row" style={{ marginTop: 16 }}>
            <Link className="btn primary" href={`/roster?hotel=${hotelId}&week=${sorted[0]}`}>See the roster</Link>
            <button className="btn plain" onClick={() => { setResult(null); setPlan(null); setOut(new Set()); setMove(false); setReason(''); }}>Give them another duty</button>
            <Link className="btn plain" href="/staff">Back to Staff</Link>
          </div>
        </div>
      </div>
    );
  }

  const row = (x: GivePerson, tick: boolean) => (
    <label key={x.employee_id} className={`pick${tick ? '' : ' still'}`}>
      {tick && <input type="checkbox" checked={!out.has(x.employee_id)} onChange={() => setOut((s) => { const n = new Set(s); if (n.has(x.employee_id)) n.delete(x.employee_id); else n.add(x.employee_id); return n; })} />}
      <Av name={x.full_name} />
      <span style={{ flex: 1 }}><b>{x.full_name}</b>
        <span className={`${x.failed.length ? 'warn' : 'muted'} small`} style={{ display: 'block' }}>
          {tick ? (x.failed.length ? `${x.given.length} of ${sorted.length} days. ${giveWhy(x)}` : x.moved ? `${x.job}, moved here from another duty` : x.job) : giveWhy(x)}
        </span></span>
    </label>
  );
  const list = (title: string, all: GivePerson[], tick: boolean) => all.length > 0 && (
    <div className="card">
      <h2>{title}</h2>
      {all.slice(0, SHOWN).map((x) => row(x, tick))}
      {all.length > SHOWN && <p className="muted">{`And ${(all.length - SHOWN).toLocaleString('en-US')} more.`}</p>}
    </div>
  );

  return (
    <div style={{ maxWidth: 1120 }}>
      <div className="head">
        <div>
          <p style={{ margin: 0 }}><Link href="/staff">Staff</Link></p>
          <h1>{`Give ${plural(ids.length, 'person', 'people')} a duty`}</h1>
          <p>Choose where and when. You see who can take it before anything is sent.</p>
        </div>
      </div>
      <div className="quick">
        <div className="card">
          <h2 style={{ marginBottom: 10 }}>Hotel</h2>
          <HotelPick hotels={hotels} value={hotelId} onChange={(id) => { setHotelId(id); if (shiftId !== OWN && shifts.find((x) => x.id === shiftId)?.hotel_id) setShiftId(null); }} />
          <h2 className="row" style={{ justifyContent: 'space-between', margin: '18px 0 10px' }}>Days
            <button className="linklike" onClick={() => setDates(Array.from({ length: 7 }, (_, i) => addDays(today, i + 1)))}>Next 7 days</button></h2>
          <div className="pickrow">
            {days14.map((d) => <button key={d} className={dates.includes(d) ? 'on' : ''} aria-pressed={dates.includes(d)} onClick={() => toggleDay(d)}>{dayLabel(d, today)}</button>)}
          </div>
          <h2 style={{ margin: '18px 0 10px' }}>Shift</h2>
          <div className="pickrow">
            {hotelShifts.map((x) => <button key={x.id} className={x.id === shiftId ? 'on' : ''} aria-pressed={x.id === shiftId} onClick={() => setShiftId(x.id)}>
              {x.name} <span className="muted small">{hhmm(x.start_time)}–{hhmm(x.end_time)}</span></button>)}
            <button className={shiftId === OWN ? 'on' : ''} aria-pressed={shiftId === OWN} onClick={() => setShiftId(OWN)}>Other times</button>
          </div>
          {shiftId === OWN && (
            <div className="form" style={{ marginTop: 12 }}>
              <Field label="Starts" type="time" value={own.start} onChange={(e) => setOwn({ ...own, start: e.target.value })} />
              <Field label="Ends" type="time" value={own.end} onChange={(e) => setOwn({ ...own, end: e.target.value })} />
              <Field label="Break (minutes)" type="number" min={0} max={180} value={own.brk} onChange={(e) => setOwn({ ...own, brk: e.target.value })} />
            </div>
          )}
          {needs.length > 0 && <p className="muted" style={{ margin: '12px 0 0' }}>{`Empty places here: ${needs.map(([job, n]) => `${n} ${job}`).join(', ')}.`}</p>}
          <details style={{ marginTop: 18 }}>
            <summary>Pickup, area and uniform</summary>
            <div className="form" style={{ marginTop: 12 }}>
              <Field label="Pickup time" placeholder="06:15" value={more.pickup_time} onChange={(e) => setMore({ ...more, pickup_time: e.target.value })} />
              <Field label="Pickup place" placeholder="Camp gate" value={more.pickup_place} onChange={(e) => setMore({ ...more, pickup_place: e.target.value })} />
              <Field label="Area" placeholder="Floors 8 to 11" value={more.area} onChange={(e) => setMore({ ...more, area: e.target.value })} />
              <Field label="Uniform" placeholder="Grey tunic, badge" value={more.uniform} onChange={(e) => setMore({ ...more, uniform: e.target.value })} />
            </div>
          </details>
        </div>

        <div className="stack" aria-live="polite">
          {error && <p className="error" role="alert">⚠ {error}</p>}
          {!ready ? (
            <div className="card"><h2>{!hotelId ? 'Choose a hotel' : 'Choose a shift'}</h2><p className="muted">Then you see who can take the duty and who cannot.</p></div>
          ) : !plan ? (
            <div className="card"><h2>Checking</h2><p className="muted">{`${(checked ?? 0).toLocaleString('en-US')} of ${ids.length.toLocaleString('en-US')} people checked`}</p></div>
          ) : (
            <>
              <div className="card giveline" aria-busy={checked !== null}>
                <div>
                  <h2>{checked !== null ? (busy ? 'Giving the duties' : 'Checking again') : `${readyOnes.length.toLocaleString('en-US')} of ${ids.length.toLocaleString('en-US')} can take it`}</h2>
                  <p className="muted">{checked !== null ? `${checked.toLocaleString('en-US')} of ${(busy ? going.length : ids.length).toLocaleString('en-US')} people` : `${hotel?.name}, ${daysText}, ${hours}`}</p>
                </div>
                <div>
                  <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={send} onChange={(e) => setSend(e.target.checked)} /> Send to staff now</label>
                  <button className="btn primary" disabled={busy || checked !== null || duties === 0} onClick={give}>{duties === 0 ? 'Nobody to give it to' : `Give ${plural(duties, 'duty', 'duties')}`}</button>
                </div>
              </div>
              {(movable > 0 || move) && (
                <label className="card option">
                  <input type="checkbox" checked={move} disabled={busy} onChange={(e) => setMove(e.target.checked)} />
                  <span><b>{`Move the ${plural(movable, 'person', 'people')} who already work${movable === 1 ? 's' : ''} then`}</b>
                    <span className="muted">Their other duty changes to this one, and their old place becomes empty.</span></span>
                </label>
              )}
              {(limited > 0 || reason) && (
                <div className="card">
                  <p className={limited ? 'warn' : 'muted'} style={{ marginTop: 0 }}>{limited ? `${plural(limited, 'person', 'people')} would go over a limit on hours or days off.` : 'Your reason is kept in the change history.'}</p>
                  {can(p, 'owner')
                    ? <Field label="To give it anyway, write why" value={reason} onChange={(e) => setReason(e.target.value)} />
                    : <p className="muted">Only the owner can go over a limit, with a written reason.</p>}
                </div>
              )}
              {list(`Already working (${busyOnes.length})`, busyOnes, false)}
              {list(`Over a limit (${limitOnes.length})`, limitOnes, false)}
              {list(`Cannot take it (${blockedOnes.length})`, blockedOnes, false)}
              {list(`Can take it (${readyOnes.length})`, readyOnes, true)}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function DutyPage() {
  return <Suspense fallback={<p className="muted">Loading</p>}><DutyInner /></Suspense>;
}
