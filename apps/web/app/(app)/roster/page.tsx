'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  copyLastWeek, createDuty, dutyMoved, dutyTold, fillSuggestions, getEmployee, isPlanningLimit, listEmployees, listHotels, listPosts, listShifts, openPosts, removeDuty,
  sendRoster, updateDuty, weekRoster,
  type Duty, type Employee, type Hotel, type HotelPost, type OpenPost, type ShiftTemplate, type Suggestion,
} from '@workforce/api';
import { SHIFT_LABELS, WEEKDAY_SHORT, addDays, dubaiTime, dubaiToday, isoWeekday, rangeText, weekStart } from '@workforce/validation';
import { HotelPick } from '@/components/hotel-pick';
import { RosterBoard } from '@/components/roster-board';
import { can, useProfile } from '@/components/session';
import { supabase } from '@/lib/supabase';

type Person = { id: string; name: string; job: string; jobRoleId: string };
type Pop =
  | { kind: 'add'; person: Person; date: string; x: number; y: number }
  | { kind: 'duty'; duty: Duty; x: number; y: number };
type Override = { message: string; retry: (reason: string) => Promise<void> };

const hhmm = (t: string) => t.slice(0, 5);
const workMins = (d: Duty) => (new Date(d.ends_at).getTime() - new Date(d.starts_at).getTime()) / 60000 - d.break_minutes;
const chipText = (d: Duty) => `${dubaiTime(d.starts_at).slice(0, 2)} - ${dubaiTime(d.ends_at).slice(0, 2)}`;

const draftText = (name: string) => `Saved for ${name}, not sent yet. They are told when you send it.`;

function RosterInner({ hotels }: { hotels: Hotel[] }) {
  const p = useProfile();
  const router = useRouter();
  const params = useSearchParams();
  const edit = can(p, 'owner', 'operations');
  const [shifts, setShifts] = useState<ShiftTemplate[]>([]);
  const [posts, setPosts] = useState<HotelPost[]>([]);
  const [hotelId, setHotelId] = useState<string | null>(params.get('hotel') || hotels[0]?.id || null);
  const [week, setWeek] = useState(weekStart(params.get('week') ?? dubaiToday()));
  const [roster, setRoster] = useState<{ here: Duty[]; elsewhere: Duty[] } | null>(null);
  const [places, setPlaces] = useState<OpenPost[]>([]); // every place needed this week, filled or not
  const open = useMemo(() => places.filter((x) => x.missing > 0), [places]);
  const [extra, setExtra] = useState<Person[]>([]);
  const [pop, setPop] = useState<Pop | null>(null);
  const [override, setOverride] = useState<Override | null>(null);
  const [msg, setMsg] = useState<{ error?: string; ok?: string } | null>(null);
  // Coming back from "Give a duty" or "Fill a post", the roster says what was done.
  const [back] = useState(() => ({ id: params.get('given') ?? params.get('draft'), sent: params.has('given') }));
  useEffect(() => {
    if (!back.id) return;
    getEmployee(supabase(), back.id).then(async (e) => {
      if (e) setMsg({ ok: back.sent ? await dutyTold(supabase(), { id: e.id, name: e.full_name }) : draftText(e.full_name) });
    }).catch(() => {});
  }, [back]);
  // null = not chosen yet: tell people at once, unless this week is still a plan that has not been sent.
  const [tellPick, setTell] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState<Duty | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<Employee[]>([]);
  const [subs, setSubs] = useState<Suggestion[] | null>(null);
  useEffect(() => setSubs(null), [pop]);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(week, i)), [week]);
  const today = dubaiToday();

  useEffect(() => {
    listShifts(supabase()).then(setShifts).catch((e) => setMsg({ error: e.message }));
  }, []);

  const load = useCallback(async () => {
    if (!hotelId) return;
    const db = supabase();
    const [r, o, ps] = await Promise.all([weekRoster(db, hotelId, week), openPosts(db, week, addDays(week, 6), hotelId), listPosts(db, hotelId)]);
    setRoster(r);
    setPlaces(o);
    setPosts(ps);
  }, [hotelId, week]);

  useEffect(() => {
    setRoster(null);
    load().catch((e) => setMsg({ error: e.message }));
    router.replace(`/roster?hotel=${hotelId ?? ''}&week=${week}`, { scroll: false });
  }, [load, hotelId, week, router]);

  // Run a change; on a planning limit the owner can go on with a written reason.
  const run = async (fn: (reason?: string) => Promise<unknown>, done?: string | (() => Promise<string>)) => {
    const said = async () => (typeof done === 'function' ? done() : done);
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      const ok = await said();
      if (ok) setMsg({ ok });
      await load();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (isPlanningLimit(e) && can(p, 'owner')) {
        setOverride({ message, retry: async (reason) => { await fn(reason); setOverride(null); setMsg({ ok: `${(await said()) ?? 'Done.'} Your reason is kept in the change history.` }); await load(); } });
      } else {
        setMsg({ error: isPlanningLimit(e) ? `${message}. Only the owner can go over this, with a written reason.` : message });
      }
    } finally {
      setBusy(false);
    }
  };

  // People on this hotel's roster this week, plus anyone added by hand.
  const people = useMemo(() => {
    const map = new Map<string, Person>();
    for (const d of roster?.here ?? []) {
      if (d.employee_id && d.employees) map.set(d.employee_id, { id: d.employee_id, name: d.employees.full_name, job: d.employees.job_roles?.name ?? '', jobRoleId: d.employees.job_role_id });
    }
    for (const x of extra) if (!map.has(x.id)) map.set(x.id, x);
    return [...map.values()].sort((a, b) => a.job.localeCompare(b.job) || a.name.localeCompare(b.name));
  }, [roster, extra]);

  const cellOf = (personId: string, date: string) => {
    const here = roster?.here.find((d) => d.employee_id === personId && d.work_date === date);
    const away = roster?.elsewhere.find((d) => d.employee_id === personId && d.work_date === date);
    return { here, away };
  };
  const hoursOf = (personId: string) =>
    Math.round([...(roster?.here ?? []), ...(roster?.elsewhere ?? [])].filter((d) => d.employee_id === personId).reduce((a, d) => a + workMins(d), 0) / 60);

  // Open posts grouped per post for the "Open post" rows.
  const openRows = useMemo(() => {
    const m = new Map<string, { label: string; byDay: Map<string, OpenPost> }>();
    for (const o of open) {
      const key = o.post_id;
      if (!m.has(key)) m.set(key, { label: `${o.department}, ${SHIFT_LABELS[o.shift_kind].toLowerCase()}`, byDay: new Map() });
      m.get(key)!.byDay.set(o.work_date, o);
    }
    return [...m.entries()];
  }, [open]);
  const missingTotal = open.reduce((a, o) => a + o.missing, 0);
  const drafts = roster?.here.filter((d) => d.status === 'draft').length ?? 0;

  const tell = tellPick ?? drafts === 0;

  const addDuty = (person: Person, date: string, shift: ShiftTemplate) =>
    run((reason) => {
      const post = posts.find((x) => x.job_role_id === person.jobRoleId && x.shift_template_id === shift.id && places.some((y) => y.post_id === x.id && y.work_date === date));
      return createDuty(supabase(), {
        employee_id: person.id, hotel_id: hotelId!, post_id: post?.id ?? null, date, start_time: hhmm(shift.start_time), end_time: hhmm(shift.end_time),
        break_minutes: shift.break_minutes, department: post?.department ?? person.job, shift_kind: shift.kind, is_outdoor: post?.is_outdoor ?? false,
        area_note: post?.area_note ?? undefined, uniform_note: post?.uniform_note ?? undefined, override_reason: reason,
      }, { send: tell });
    }, date < today ? `Added for ${person.name}. That day is over, so no alert was sent.` : tell ? () => dutyTold(supabase(), person) : draftText(person.name));

  const changeShift = (d: Duty, shift: ShiftTemplate) =>
    run((reason) => {
      const s = new Date(`${d.work_date}T${hhmm(shift.start_time)}:00+04:00`);
      const endDate = shift.end_time <= shift.start_time ? addDays(d.work_date, 1) : d.work_date;
      const e = new Date(`${endDate}T${hhmm(shift.end_time)}:00+04:00`);
      return updateDuty(supabase(), d.id, { starts_at: s.toISOString(), ends_at: e.toISOString(), break_minutes: shift.break_minutes, shift_kind: shift.kind, override_reason: reason ?? null });
    });

  // Drag a duty to another day (same person) or to another person's free day.
  const drop = (d: Duty, personId: string, date: string) => {
    setDragging(null);
    setDropOn(null);
    if (d.employee_id === personId && d.work_date === date) return;
    const shiftDays = (new Date(date).getTime() - new Date(d.work_date).getTime()) / 86_400_000;
    const move = (iso: string) => new Date(new Date(iso).getTime() + shiftDays * 86_400_000).toISOString();
    run((reason) => updateDuty(supabase(), d.id, {
      employee_id: personId, starts_at: move(d.starts_at), ends_at: move(d.ends_at), override_reason: reason ?? null,
    }), d.status === 'draft' ? undefined : 'Moved. The staff member gets a change alert to confirm.');
  };

  useEffect(() => {
    if (search.trim().length < 2) return setFound([]);
    const h = setTimeout(() => listEmployees(supabase(), { search, status: 'active' }).then((r) => setFound(r.slice(0, 6))).catch(() => {}), 250);
    return () => clearTimeout(h);
  }, [search]);

  const at = (e: React.MouseEvent) => ({ x: Math.min(e.clientX, window.innerWidth - 340), y: Math.max(12, Math.min(e.clientY + 12, window.innerHeight - 460)) });

  return (
    <>
      <div className="head">
        <div>
          <h1>Roster</h1>
          <p>
            <button className="btn quiet" style={{ minHeight: 36, padding: '0 12px', marginRight: 8 }} aria-label="Week before" onClick={() => setWeek(addDays(week, -7))}>‹</button>
            {rangeText(week, addDays(week, 6))}
            <button className="btn quiet" style={{ minHeight: 36, padding: '0 12px', marginLeft: 8 }} aria-label="Next week" onClick={() => setWeek(addDays(week, 7))}>›</button>
          </p>
        </div>
        {edit && hotelId && (
          <div className="row">
            <button className="btn plain" disabled={busy} onClick={() => run(async () => {
              const r = await copyLastWeek(supabase(), hotelId, week);
              if (!r.copied && !r.skipped.length && !places.length) return setMsg({ ok: 'Nothing to copy: this hotel has no days this week yet. Pick them in the weekly schedule.' });
              setMsg({ ok: `Copied ${r.copied} duties as drafts.` + (r.skipped.length ? ` Skipped ${r.skipped.length}: ` + r.skipped.slice(0, 3).map((s) => `${s.name} (${s.reason})`).join('; ') : '') });
            })}>Copy last week</button>
            <Link className="btn plain" href={`/roster/schedule?week=${week}&hotel=${hotelId}`}>Pick days</Link>
            <Link className="btn plain" href="/roster/message">Hotel message</Link>
            <Link className="btn plain" href={`/roster/quick?hotel=${hotelId}`}>Staff a hotel</Link>
            <Link className="btn dark" href={`/roster/auto?hotel=${hotelId}`}>⚡ Fill empty places</Link>
            <button className="btn primary" disabled={busy || drafts === 0} onClick={() => run(async () => {
              const n = await sendRoster(supabase(), hotelId, week);
              setMsg({ ok: `Sent ${n} duties. Each person gets an alert and confirms in MyWorkforce.` });
            })}>{drafts ? `Send to staff (${drafts})` : 'Sent to staff'}</button>
          </div>
        )}
      </div>

      <HotelPick hotels={hotels} value={hotelId} onChange={(id) => { setExtra([]); setHotelId(id); }} onAll={hotels.length > 1 ? () => router.push(`/roster?week=${week}`) : undefined} />
      {hotels.length === 0 && <p className="muted">No hotels yet. <Link href="/hotels">Add a hotel</Link> first.</p>}

      {edit && roster && !places.length && week >= weekStart(today) && (
        <div className="card notice">
          <div><b>Nothing is planned here this week.</b> Send staff to this hotel and they show here.</div>
          <Link className="btn dark" href={`/send?hotel=${hotelId}&date=${week > today ? week : addDays(today, 1)}`}>Send staff</Link>
        </div>
      )}
      {missingTotal > 0 && (
        <div className="card notice">
          <div>
            <b className="warn">{missingTotal} {missingTotal === 1 ? 'post is' : 'posts are'} empty this week.</b>{' '}
            {open[0] && <>First: {open[0].department}, {WEEKDAY_SHORT[isoWeekday(open[0].work_date) - 1]} {Number(open[0].work_date.slice(8))}, {dubaiTime(open[0].starts_at)}.</>}
          </div>
          {edit && open[0] && <Link className="btn dark" href={`/roster/fill?post=${open[0].post_id}&date=${open[0].work_date}`}>Find people</Link>}
        </div>
      )}

      {msg && (msg.error || msg.ok) && (
        <div className="said">
          {msg.error ? <p className="error" role="alert">⚠ {msg.error}</p> : <p className="ok" role="status">✓ {msg.ok}</p>}
          <button type="button" aria-label="Close" onClick={() => setMsg(null)}>×</button>
        </div>
      )}

      <div className="card scroll" style={{ padding: '16px 12px' }}>
        {!roster ? <p className="muted" style={{ padding: 16 }}>Loading</p> : (
          <table className="roster">
            <thead>
              <tr>
                <th>Staff</th>
                {days.map((d) => (
                  <th key={d} className={d === today ? 'today' : ''}>{WEEKDAY_SHORT[isoWeekday(d) - 1]} {Number(d.slice(8))}</th>
                ))}
                <th style={{ textAlign: 'right', paddingRight: 10 }}>Hours</th>
              </tr>
            </thead>
            <tbody>
              {people.map((person) => (
                <tr key={person.id}>
                  <td className="who"><Link href={`/staff/${person.id}`} style={{ textDecoration: 'none' }}><b>{person.name}</b></Link><span>{person.job}</span></td>
                  {days.map((date) => {
                    const { here, away } = cellOf(person.id, date);
                    const key = `${person.id}:${date}`;
                    if (here) {
                      return (
                        <td key={date} className="cell">
                          <button
                            className={`chip ${here.shift_kind}${here.status === 'draft' ? ' draft' : ''}`}
                            draggable={edit}
                            onDragStart={() => setDragging(here)}
                            onDragEnd={() => setDragging(null)}
                            onClick={(e) => edit && setPop({ kind: 'duty', duty: here, ...at(e) })}
                            aria-label={`${person.name}, ${date}, ${dubaiTime(here.starts_at)} to ${dubaiTime(here.ends_at)}, ${here.status === 'draft' ? 'not sent' : here.status}`}
                          >
                            {chipText(here)}
                            {here.status === 'draft' && <small>Not sent</small>}
                          </button>
                        </td>
                      );
                    }
                    if (away) {
                      return <td key={date} className="cell"><div className="chip elsewhere" title={`${dubaiTime(away.starts_at)} to ${dubaiTime(away.ends_at)}`}>{away.hotels?.short_name}</div></td>;
                    }
                    return (
                      <td key={date} className="cell"
                        onDragOver={(e) => { if (dragging) { e.preventDefault(); setDropOn(key); } }}
                        onDragLeave={() => setDropOn(null)}
                        onDrop={(e) => { e.preventDefault(); if (dragging) drop(dragging, person.id, date); }}>
                        <button className={`chip off${dropOn === key ? ' drop' : ''}`} disabled={!edit}
                          onClick={(e) => edit && setPop({ kind: 'add', person, date, ...at(e) })}
                          aria-label={`${person.name}, ${date}, off. Give a duty`}>Off</button>
                      </td>
                    );
                  })}
                  <td className="hours">{hoursOf(person.id)}</td>
                </tr>
              ))}
              {openRows.map(([postId, row]) => (
                <tr key={postId}>
                  <td className="who"><b className="warn">Open post</b><span>{row.label}</span></td>
                  {days.map((date) => {
                    const o = row.byDay.get(date);
                    return (
                      <td key={date} className="cell">
                        {o && (edit
                          ? <Link className="chip empty" style={{ textDecoration: 'none' }} href={`/roster/fill?post=${postId}&date=${date}`}>Fill{o.missing > 1 ? ` ${o.missing}` : ''}</Link>
                          : <div className="chip empty">{o.missing} empty</div>)}
                      </td>
                    );
                  })}
                  <td />
                </tr>
              ))}
              {people.length === 0 && openRows.length === 0 && (
                <tr><td colSpan={9} className="muted" style={{ padding: 16 }}>No duties this week yet. {edit ? 'Copy last week, or add people below.' : ''}</td></tr>
              )}
            </tbody>
          </table>
        )}
        {edit && roster && (
          <div style={{ padding: '12px 10px 4px', maxWidth: 420, position: 'relative' }}>
            <label className="field">Add a person to this week
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, staff no or phone" />
            </label>
            {found.length > 0 && (
              <div className="card" style={{ position: 'absolute', zIndex: 5, padding: 8, width: '100%', boxShadow: '0 8px 30px rgba(0,0,0,0.12)' }}>
                {found.map((e) => (
                  <button key={e.id} className="btn plain" style={{ width: '100%', justifyContent: 'space-between' }}
                    onClick={() => { setExtra((x) => [...x, { id: e.id, name: e.full_name, job: e.job_roles?.name ?? '', jobRoleId: e.job_role_id }]); setSearch(''); setFound([]); }}>
                    <span>{e.full_name}</span><span className="muted">{e.job_roles?.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="legend">
        <span><i style={{ background: 'var(--leave-bg)' }} />Morning</span>
        <span><i style={{ background: 'var(--evening)' }} />Evening</span>
        <span><i style={{ background: 'var(--deep)', border: '1px solid var(--line)' }} />Night</span>
        <span><i style={{ background: 'var(--violet-soft)' }} />On leave</span>
        <span><i style={{ background: 'var(--card)', border: '1.5px solid var(--disabled)' }} />Other hotel</span>
        <span><i style={{ background: 'var(--warning-soft)' }} />Empty post</span>
        <span><i style={{ background: 'var(--quiet)', outline: '2px dashed var(--accent)', outlineOffset: -3 }} />Not sent yet</span>
      </div>
      {edit && <p className="muted" style={{ marginTop: 12 }}>Click a day to give a duty or change it. Drag a duty to another day or person to move it.</p>}

      {pop && <div className="back" onClick={() => { setPop(null); setSubs(null); }} />}
      {pop?.kind === 'add' && (
        <div className="pop" style={{ left: pop.x, top: pop.y, maxHeight: `calc(100vh - ${pop.y + 12}px)` }}>
          <h3>{pop.person.name}, {WEEKDAY_SHORT[isoWeekday(pop.date) - 1]} {Number(pop.date.slice(8))}</h3>
          {shifts.filter((s) => !s.hotel_id || s.hotel_id === hotelId).map((s) => (
            <button key={s.id} className="btn quiet" style={{ width: '100%', marginTop: 8, justifyContent: 'space-between' }} disabled={busy}
              onClick={() => { const x = pop; setPop(null); addDuty(x.person, x.date, s); }}>
              <span>{s.name}</span><span>{hhmm(s.start_time)} to {hhmm(s.end_time)}</span>
            </button>
          ))}
          <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={tell} onChange={(e) => setTell(e.target.checked)} /> Tell {pop.person.name.split(' ')[0]} now</label>
          {!tell && <p className="muted small" style={{ margin: '4px 0 0' }}>Saved as not sent. Send the week when the plan is ready.</p>}
          <Link className="btn plain" style={{ width: '100%', marginTop: 8 }} href={`/roster/give?employee=${pop.person.id}&hotel=${hotelId}&date=${pop.date}`}>Other times and details</Link>
        </div>
      )}
      {pop?.kind === 'duty' && (
        <div className="pop" style={{ left: pop.x, top: pop.y, maxHeight: `calc(100vh - ${pop.y + 12}px)` }}>
          <h3>{pop.duty.employees?.full_name}</h3>
          <p className="muted" style={{ margin: '0 0 8px' }}>
            {dubaiTime(pop.duty.starts_at)} to {dubaiTime(pop.duty.ends_at)} · {pop.duty.status === 'draft' ? 'Not sent yet' : pop.duty.status === 'seen' ? 'Seen by staff' : 'Sent, not yet seen'}
          </p>
          {pop.duty.status === 'draft' && (
            <button className="btn primary" style={{ width: '100%', marginTop: 8 }} disabled={busy}
              onClick={() => { const d = pop.duty; setPop(null); run(() => updateDuty(supabase(), d.id, { status: 'sent' }), () => dutyTold(supabase(), { id: d.employee_id!, name: d.employees?.full_name ?? 'The staff member' })); }}>
              Send to {pop.duty.employees?.full_name.split(' ')[0] ?? 'them'} now
            </button>
          )}
          {shifts.filter((s) => (!s.hotel_id || s.hotel_id === hotelId) && s.kind !== pop.duty.shift_kind).map((s) => (
            <button key={s.id} className="btn quiet" style={{ width: '100%', marginTop: 8, justifyContent: 'space-between' }} disabled={busy}
              onClick={() => { const d = pop.duty; setPop(null); changeShift(d, s); }}>
              <span>Change to {s.name}</span><span>{hhmm(s.start_time)} to {hhmm(s.end_time)}</span>
            </button>
          ))}
          {subs === null ? (
            <button className="btn dark" style={{ width: '100%', marginTop: 8 }} disabled={busy}
              onClick={async () => {
                const d = pop.duty;
                setSubs([]);
                try {
                  const all = await fillSuggestions(supabase(), {
                    hotelId: d.hotel_id, startsAt: d.starts_at, endsAt: d.ends_at, breakMinutes: d.break_minutes,
                    jobRoleId: d.employees?.job_role_id ?? null, outdoor: d.is_outdoor,
                  });
                  setSubs(all.filter((x) => x.employee_id !== d.employee_id && !x.blocked).slice(0, 6));
                } catch (x) { setSubs(null); setMsg({ error: x instanceof Error ? x.message : String(x) }); }
              }}>
              Find a replacement
            </button>
          ) : (
            <div style={{ marginTop: 8 }}>
              <p className="muted small" style={{ margin: '0 0 4px' }}>Free for this time, best first</p>
              {subs.map((x) => (
                <button key={x.employee_id} className="btn quiet" style={{ width: '100%', marginTop: 6, justifyContent: 'space-between' }} disabled={busy}
                  onClick={() => {
                    const d = pop.duty; setPop(null); setSubs(null);
                    run((reason) => updateDuty(supabase(), d.id, { employee_id: x.employee_id, override_reason: reason ?? null }),
                      d.status === 'draft' ? `${x.full_name} replaces ${d.employees?.full_name ?? 'them'}.`
                        : () => dutyMoved(supabase(), { id: x.employee_id, name: x.full_name }, d.employees?.full_name ?? 'them'));
                  }}>
                  <span>{x.full_name}</span><span className={x.needs_override ? 'warn small' : 'muted small'} style={{ margin: 0 }}>{x.needs_override ? 'Over a limit' : x.job_role}</span>
                </button>
              ))}
              {subs.length === 0 && <p className="muted small">Looking, or nobody free for this time.</p>}
            </div>
          )}
          <button className="btn danger" style={{ width: '100%', marginTop: 8 }} disabled={busy}
            onClick={() => { const d = pop.duty; setPop(null); run(() => removeDuty(supabase(), d), d.status === 'draft' ? 'Duty removed.' : 'Duty cancelled. The staff member is told.'); }}>
            {pop.duty.status === 'draft' ? 'Remove duty' : 'Cancel duty'}
          </button>
        </div>
      )}
      {override && (
        <>
          <div className="back" style={{ background: 'rgba(11,21,80,0.35)' }} />
          <form className="pop" style={{ left: '50%', top: '30%', transform: 'translateX(-50%)', width: 420 }}
            onSubmit={async (e) => {
              e.preventDefault();
              const reason = String(new FormData(e.currentTarget).get('reason') ?? '').trim();
              if (reason.length < 5) return setMsg({ error: 'Write the reason (at least 5 letters).' });
              try { await override.retry(reason); }
              catch (x) { setOverride(null); setMsg({ error: x instanceof Error ? x.message : String(x) }); }
            }}>
            <h3>Over a planning limit</h3>
            <p className="warn" style={{ marginTop: 0 }}>⚠ {override.message}</p>
            <label className="field">Your reason (kept in the change history)<textarea name="reason" required minLength={5} /></label>
            <div className="row">
              <button className="btn dark" type="submit">Go ahead</button>
              <button className="btn quiet" type="button" onClick={() => setOverride(null)}>Cancel</button>
            </div>
          </form>
        </>
      )}
    </>
  );
}

/** The roster opens on every hotel together; choosing one opens its week. */
function RosterChoice() {
  const params = useSearchParams();
  const [hotels, setHotels] = useState<Hotel[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { listHotels(supabase(), { activeOnly: true }).then(setHotels).catch((e) => setError(e.message)); }, []);
  if (error) return <p className="error">{error}</p>;
  if (!hotels) return <p className="muted">Loading</p>;
  if (hotels.length > 1 && !params.get('hotel')) return <RosterBoard hotels={hotels} week={weekStart(params.get('week') ?? dubaiToday())} />;
  return <RosterInner hotels={hotels} />;
}

export default function RosterPage() {
  return (
    <Suspense fallback={<p className="muted">Loading</p>}>
      <RosterChoice />
    </Suspense>
  );
}
