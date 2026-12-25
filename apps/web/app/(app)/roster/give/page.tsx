'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import {
  busyOn, createDuty, getEmployee, isPlanningLimit, listEmployees, listHotels, listJobRoles, listShifts,
  type Employee, type Hotel, type JobRole, type ShiftTemplate,
} from '@workforce/api';
import { SHIFT_KINDS, SHIFT_LABELS, dubaiToday, dutyInputSchema } from '@workforce/validation';
import { can, useProfile } from '@/components/session';
import { Field, Select, firstIssue, formObject } from '@/components/ui';
import { supabase } from '@/lib/supabase';

const hhmm = (t: string) => t.slice(0, 5);

function GiveInner() {
  const p = useProfile();
  const router = useRouter();
  const params = useSearchParams();
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [shifts, setShifts] = useState<ShiftTemplate[]>([]);
  const [person, setPerson] = useState<Employee | null>(null);
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<Employee[]>([]);
  const [jobs, setJobs] = useState<JobRole[]>([]);
  const [jobId, setJobId] = useState('');
  const [staff, setStaff] = useState<Employee[]>([]);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [hotelId, setHotelId] = useState(params.get('hotel') ?? '');
  const [date, setDate] = useState(params.get('date') ?? dubaiToday());
  const [times, setTimes] = useState({ start: '07:00', end: '16:00', brk: '60', kind: 'morning' as (typeof SHIFT_KINDS)[number] });
  const [error, setError] = useState<string | null>(null);
  const [limit, setLimit] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const db = supabase();
    Promise.all([listHotels(db, { activeOnly: true }), listShifts(db), listJobRoles(db), listEmployees(db, { status: 'active' })])
      .then(([h, s, j, e]) => { setHotels(h); setShifts(s); setJobs(j); setStaff(e); });
    const id = params.get('employee');
    if (id) getEmployee(db, id).then(setPerson).catch(() => {});
  }, [params]);

  useEffect(() => {
    if (search.trim().length < 2) return setFound([]);
    const h = setTimeout(() => listEmployees(supabase(), { search, status: 'active' }).then((r) => setFound(r.slice(0, 6))).catch(() => {}), 250);
    return () => clearTimeout(h);
  }, [search]);

  // Who already has a duty on the chosen day, so the list can show who is free.
  useEffect(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    busyOn(supabase(), date).then(setBusyIds).catch(() => {});
  }, [date]);

  if (!can(p, 'owner', 'operations')) return <p className="error">Only the owner or operations can give duties.</p>;

  // The list shows the shift that has these times, so a picked shift stays picked.
  const hotelShifts = shifts.filter((s) => !s.hotel_id || s.hotel_id === hotelId);
  const shiftId = hotelShifts.find((s) => hhmm(s.start_time) === times.start && hhmm(s.end_time) === times.end && s.kind === times.kind && String(s.break_minutes) === times.brk)?.id ?? '';

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    const f = formObject(e.currentTarget);
    const parsed = dutyInputSchema.safeParse({
      ...f, employee_id: person?.id, start_time: times.start, end_time: times.end, break_minutes: times.brk, shift_kind: times.kind,
      is_outdoor: f.is_outdoor === 'on', override_reason: limit ? f.override_reason : undefined,
    });
    if (!parsed.success) return setError(firstIssue(parsed.error));
    if (limit && (parsed.data.override_reason ?? '').length < 5) return setError('Write the reason for going over the limit.');
    setBusy(true);
    try {
      await createDuty(supabase(), parsed.data, { send: f.send === 'on' });
      router.push(`/roster?hotel=${parsed.data.hotel_id}&week=${parsed.data.date}&${f.send === 'on' ? 'given' : 'draft'}=${person!.id}`);
    } catch (x) {
      if (isPlanningLimit(x)) {
        setLimit((x as Error).message);
        setError(can(p, 'owner') ? null : `${(x as Error).message}. Only the owner can go over this, with a written reason.`);
      } else setError(x instanceof Error ? x.message : String(x));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ maxWidth: 820 }}>
      <div className="head">
        <div>
          <p style={{ margin: 0 }}><Link href="/roster">Roster</Link></p>
          <h1>Give a duty</h1>
          <p>The rules are checked when you save: documents, clashes, hours and the outdoor summer ban.</p>
        </div>
      </div>
      <form className="card" onSubmit={submit}>
        <div style={{ marginBottom: 16, position: 'relative' }}>
          {person ? (
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div><b style={{ fontSize: 20 }}>{person.full_name}</b> <span className="muted">{person.job_roles?.name}, ID {person.staff_no}</span></div>
              <button type="button" className="btn quiet" onClick={() => setPerson(null)}>Change person</button>
            </div>
          ) : (
            <>
              <p className="muted small" style={{ margin: "0 0 8px" }}>Job</p>
              <div className="pickrow" style={{ marginBottom: 14 }}>
                {jobs.map((j) => (
                  <button type="button" key={j.id} className={j.id === jobId ? 'on' : ''} aria-pressed={j.id === jobId} onClick={() => setJobId(j.id === jobId ? '' : j.id)}>{j.name}</button>
                ))}
              </div>
              {jobId && (
                <div style={{ marginBottom: 14 }}>
                  {staff.filter((x) => x.job_role_id === jobId)
                    .sort((a, b) => Number(busyIds.has(a.id)) - Number(busyIds.has(b.id)) || a.full_name.localeCompare(b.full_name))
                    .slice(0, 30).map((x) => {
                      const has = busyIds.has(x.id);
                      return (
                        <button type="button" key={x.id} className="btn plain" style={{ width: '100%', justifyContent: 'space-between', border: '1px solid var(--line)', marginTop: 6 }}
                          onClick={() => { setPerson(x); setSearch(''); }}>
                          <span>{x.full_name} <span className="muted small">ID {x.staff_no}</span></span>
                          <span className={has ? 'warn small' : 'ok small'} style={{ margin: 0 }}>{has ? 'Has a duty that day' : 'Free that day'}</span>
                        </button>
                      );
                    })}
                  {staff.filter((x) => x.job_role_id === jobId).length > 30 && <p className="muted small">The first 30 are shown, free people first. Search below for anyone else.</p>}
                  {staff.filter((x) => x.job_role_id === jobId).length === 0 && <p className="muted">Nobody has this job yet.</p>}
                </div>
              )}
              <Field label={jobId ? 'Or search anyone' : 'Person'} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, staff no or phone" />
              {found.map((x) => (
                <button type="button" key={x.id} className="btn plain" style={{ width: '100%', justifyContent: 'space-between', border: '1px solid var(--line)', marginTop: 6 }}
                  onClick={() => { setPerson(x); setSearch(''); }}>
                  <span>{x.full_name}</span><span className="muted">{x.job_roles?.name}</span>
                </button>
              ))}
            </>
          )}
        </div>
        <div className="form">
          <Select label="Hotel" name="hotel_id" value={hotelId} onChange={(e) => setHotelId(e.target.value)} options={[{ value: '', label: 'Choose' }, ...hotels.map((h) => ({ value: h.id, label: h.name }))]} />
          <Field label="Date" name="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          <Select label="Shift" value={shiftId} onChange={(e) => {
            const s = shifts.find((x) => x.id === e.target.value);
            if (s) setTimes({ start: hhmm(s.start_time), end: hhmm(s.end_time), brk: String(s.break_minutes), kind: s.kind });
          }} options={[{ value: '', label: 'Own times' }, ...hotelShifts.map((s) => ({ value: s.id, label: `${s.name}, ${hhmm(s.start_time)} to ${hhmm(s.end_time)}` }))]} />
          <Field label="Starts" type="time" value={times.start} onChange={(e) => setTimes({ ...times, start: e.target.value })} required />
          <Field label="Ends (earlier than start = next day)" type="time" value={times.end} onChange={(e) => setTimes({ ...times, end: e.target.value })} required />
          <Field label="Break (minutes)" type="number" value={times.brk} onChange={(e) => setTimes({ ...times, brk: e.target.value })} />
          <Select label="Colour on the roster" value={times.kind} onChange={(e) => setTimes({ ...times, kind: e.target.value as typeof times.kind })}
            options={SHIFT_KINDS.map((k) => ({ value: k, label: SHIFT_LABELS[k] }))} />
          <Field key={person?.id ?? 'none'} label="Department" name="department" placeholder="Housekeeping" defaultValue={person?.job_roles?.name ?? ''} />
          <Field label="Area" name="area_note" placeholder="Floors 8 to 11" />
          <Field label="Pickup time" name="pickup_time" placeholder="13:15" />
          <Field label="Pickup place" name="pickup_place" placeholder="Camp gate" />
          <Field label="Uniform" name="uniform_note" placeholder="Grey tunic, badge" />
        </div>
        <div className="row" style={{ marginTop: 16 }}>
          <label className="row"><input type="checkbox" name="is_outdoor" /> Outdoor work</label>
          <label className="row"><input type="checkbox" name="send" defaultChecked /> Send to the staff member now</label>
        </div>
        {limit && (
          <div style={{ marginTop: 16 }}>
            <p className="warn">⚠ {limit}</p>
            {can(p, 'owner') && <label className="field">Your reason for going over this limit (kept in the change history)<textarea name="override_reason" /></label>}
          </div>
        )}
        {error && <p className="error" role="alert">⚠ {error}</p>}
        <button className="btn dark" style={{ marginTop: 16 }} disabled={!person || busy} type="submit">{limit && can(p, 'owner') ? 'Give the duty anyway' : 'Give the duty'}</button>
      </form>
    </div>
  );
}

export default function GivePage() {
  return <Suspense fallback={<p className="muted">Loading</p>}><GiveInner /></Suspense>;
}
