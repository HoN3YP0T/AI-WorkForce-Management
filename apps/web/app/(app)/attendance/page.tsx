'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import writeXlsxFile from 'write-excel-file/browser';
import {
  attendanceDay, attendanceRange, correctAttendance, listCorrections, listHotels, listSignoffs, listSupervisorHotels,
  punchesFor, selfieLink, signOff, trackDay, shiftTrack, offLine, placeLine, mapLink, minutesShort, OFF_LABEL,
  type AttendanceCorrection, type AttendanceRow, type Hotel, type ShiftTrack, type Signoff, type TrackDayRow,
} from '@workforce/api';
import { addDays, correctionInputSchema, dubaiMoment, dubaiTime, dubaiToday, formatDate, longDay, minutesText } from '@workforce/validation';
import { can, useProfile } from '@/components/session';
import { Field, Select, firstIssue } from '@/components/ui';
import { supabase } from '@/lib/supabase';

type Row = { a: AttendanceRow; fixes: AttendanceCorrection[] };

/** Location during the shift: where the person was last, and how long location or internet was off. */
function LocationCell({ t, onOpen }: { t: TrackDayRow | undefined; onOpen: () => void }) {
  if (!t) return <span className="muted">—</span>;
  const off = offLine(t);
  const away = t.last_distance_m != null && t.last_distance_m > t.clock_radius_m;
  return (
    <div>
      {t.off_now ? <span className="badge bad">{OFF_LABEL[t.off_now]} now</span>
        : t.live ? <span className={`badge ${away ? 'bad' : 'good'}`}>{placeLine(t.last_distance_m, t.clock_radius_m)}</span>
        : off ? null : <span className="badge good">On all shift</span>}
      {t.live && t.last_at && <span className="muted" style={{ fontSize: 14, marginLeft: 6 }}>at {dubaiTime(t.last_at)}</span>}
      {off && <div className="warn" style={{ fontSize: 14, marginTop: 4 }}>{off}</div>}
      <button className="btn quiet" style={{ minHeight: 28, padding: '0 10px', marginTop: 4 }} onClick={onOpen}>Details</button>
    </div>
  );
}

function StateBadge({ row }: { row: Row }) {
  const { a } = row;
  const started = new Date(a.starts_at).getTime() < Date.now();
  if (!a.clock_in_at && a.state !== 'absent') {
    if (!started) return <span className="badge">Starts later</span>;
    if (new Date(a.ends_at).getTime() < Date.now()) return <span className="badge bad">Absent</span>;
    return <span className="badge bad">Not arrived</span>;
  }
  if (a.state === 'absent') return <span className="badge bad">Absent</span>;
  if (a.state === 'late') return <span className="badge bad">Late {minutesText(a.late_minutes ?? 0)}</span>;
  return <span className="badge good">On time</span>;
}

export default function AttendancePage() {
  const p = useProfile();
  const fixer = can(p, 'owner', 'operations');
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [hotelId, setHotelId] = useState<string>('');
  const [date, setDate] = useState(dubaiToday());
  const [rows, setRows] = useState<Row[] | null>(null);
  const [signoffs, setSignoffs] = useState<Signoff[]>([]);
  const [fixing, setFixing] = useState<{ duty: AttendanceRow; field: 'clock_in_at' | 'clock_out_at' } | null>(null);
  const [msg, setMsg] = useState<{ error?: string; ok?: string }>({});
  const [busy, setBusy] = useState(false);
  const seesTrack = can(p, 'owner', 'hr', 'operations') || p.role === 'supervisor';
  const [track, setTrack] = useState<Map<string, TrackDayRow>>(new Map());
  const [open, setOpen] = useState<ShiftTrack | null>(null);

  useEffect(() => {
    (async () => {
      const db = supabase();
      let h = await listHotels(db, { activeOnly: true });
      if (p.role === 'supervisor') {
        const mine = new Set((await listSupervisorHotels(db)).filter((x) => x.profile_id === p.id).map((x) => x.hotel_id));
        h = h.filter((x) => mine.has(x.id));
      }
      setHotels(h);
      setHotelId(h[0]?.id ?? '');
    })().catch((e) => setMsg({ error: e.message }));
  }, [p]);

  const load = useCallback(async () => {
    if (!hotelId) return;
    const db = supabase();
    const list = await attendanceDay(db, hotelId, date);
    const fixes = await listCorrections(db, list.map((a) => a.duty_id));
    setRows(list.map((a) => ({ a, fixes: fixes.filter((f) => f.duty_id === a.duty_id) })));
    setSignoffs(await listSignoffs(db, hotelId));
    if (seesTrack) setTrack(new Map((await trackDay(db, date, hotelId).catch(() => [])).map((t) => [t.duty_id, t])));
  }, [hotelId, date, seesTrack]);

  useEffect(() => {
    setRows(null);
    load().catch((e) => setMsg({ error: e.message }));
    const t = setInterval(() => load().catch(() => {}), 60_000);
    return () => clearInterval(t);
  }, [load]);

  const counts = useMemo(() => {
    const c = { in: 0, late: 0, missing: 0, later: 0 };
    for (const x of rows ?? []) {
      if (x.a.clock_in_at) { c.in++; if (x.a.state === 'late') c.late++; }
      else if (new Date(x.a.starts_at).getTime() > Date.now()) c.later++;
      else c.missing++;
    }
    return c;
  }, [rows]);

  const lastSigned = signoffs[0]?.to_date;
  const locked = !!lastSigned && date <= lastSigned;
  const yesterday = addDays(dubaiToday(), -1);

  const download = async () => {
    setBusy(true);
    try {
      const from = date.slice(0, 8) + '01';
      const { duties, records } = await attendanceRange(supabase(), from, date, hotelId || undefined);
      const hotel = hotels.find((h) => h.id === hotelId);
      const head = ['Date', 'Staff no', 'Name', 'Hotel', 'Duty start', 'Duty end', 'Clock in', 'Clock out', 'Worked (h)', 'Overtime (h)', 'State', 'Offline', 'Corrected']
        .map((value) => ({ value, fontWeight: 'bold' as const }));
      const data = duties.map((d) => {
        const r = records.find((x) => x.duty_id === d.id);
        return [
          { type: String, value: d.work_date }, { type: Number, value: d.employees?.staff_no ?? 0 }, { type: String, value: d.employees?.full_name ?? '' },
          { type: String, value: d.hotels?.name ?? '' }, { type: String, value: dubaiTime(d.starts_at) }, { type: String, value: dubaiTime(d.ends_at) },
          { type: String, value: r?.clock_in_at ? dubaiTime(r.clock_in_at) : '' }, { type: String, value: r?.clock_out_at ? dubaiTime(r.clock_out_at) : '' },
          { type: Number, value: r?.worked_minutes != null ? Math.round(r.worked_minutes / 6) / 10 : 0 },
          { type: Number, value: r?.overtime_minutes != null ? Math.round(r.overtime_minutes / 6) / 10 : 0 },
          { type: String, value: r ? r.state.replace('_', ' ') : (new Date(d.ends_at) < new Date() ? 'absent' : 'not yet') },
          { type: String, value: r && (r.clock_in_offline || r.clock_out_offline) ? 'yes' : '' }, { type: String, value: r?.corrected ? 'yes' : '' },
        ];
      });
      await writeXlsxFile([head, ...data] as never, { columns: head.map(() => ({ width: 14 })) }).toFile(`attendance-${hotel?.short_name ?? 'all'}-${from}-to-${date}.xlsx`);
    } catch (e) {
      setMsg({ error: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="head">
        <div><h1>Attendance</h1><p>{longDay(date)}{date === dubaiToday() ? `, live, updated ${dubaiTime(new Date())}` : ''}</p></div>
        {can(p, 'owner', 'hr', 'operations', 'accountant') && <button className="btn plain" disabled={busy} onClick={download}>Download Excel (month to date)</button>}
      </div>
      <div className="card" style={{ marginBottom: 20 }}>
        <div className="form" style={{ maxWidth: 640 }}>
          <Select label="Hotel" value={hotelId} onChange={(e) => setHotelId(e.target.value)} options={hotels.map((h) => ({ value: h.id, label: h.name }))} />
          <Field label="Day" type="date" value={date} max={dubaiToday()} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </div>
        {hotels.length === 0 && <p className="muted">{p.role === 'supervisor' ? 'You are not set as supervisor of any hotel yet. Ask the owner.' : 'No hotels yet.'}</p>}
      </div>

      <div className="stats">
        <div className="stat dark"><div className="label">Clocked in</div><div className="big">{counts.in}</div><div className="sub">{counts.late} late</div></div>
        <div className="stat"><div className="label">Not arrived</div><div className="big">{counts.missing}</div><div className="sub">After the start time</div></div>
        <div className="stat"><div className="label">Start later</div><div className="big">{counts.later}</div><div className="sub">Duty not started yet</div></div>
        <div className="stat">
          <div className="label">Signed off by the hotel</div>
          <div className="big" style={{ fontSize: 28 }}>{lastSigned ? `Up to ${formatDate(lastSigned).replace(/ \d{4}$/, '')}` : 'Not yet'}</div>
          {(fixer || p.role === 'supervisor') && hotelId && (!lastSigned || lastSigned < yesterday) && (
            <button className="btn quiet" style={{ marginTop: 8 }} disabled={busy} onClick={async () => {
              if (!confirm(`Sign off attendance up to ${formatDate(yesterday)}? After this, those days can no longer be corrected here.`)) return;
              try { const r = await signOff(supabase(), hotelId, yesterday); setMsg({ ok: `Signed off ${formatDate(r.from)} to ${formatDate(r.to)}.` }); await load(); }
              catch (e) { setMsg({ error: (e as Error).message }); }
            }}>Sign off up to yesterday</button>
          )}
        </div>
      </div>

      {msg.error && <p className="error" role="alert">⚠ {msg.error}</p>}
      {msg.ok && <p className="ok" role="status">✓ {msg.ok}</p>}

      <div className="card table-card scroll">
        <table className="list">
          <thead>
            <tr><th>Name</th><th>Duty</th><th>Clock in</th><th>Clock out</th><th className="num">Worked</th><th>Status</th>{seesTrack && <th>Location during shift</th>}<th /></tr>
          </thead>
          <tbody>
            {rows?.map((row) => {
              const { a: d, fixes } = row;
              const r = d;
              return (
                <tr key={d.duty_id}>
                  <td><b>{d.full_name}</b><br /><span className="muted">{d.job_role}, ID {d.staff_no}</span></td>
                  <td>{dubaiTime(d.starts_at)} to {dubaiTime(d.ends_at)}</td>
                  <td>
                    {r.clock_in_at ? dubaiTime(r.clock_in_at) : '—'}
                    {r.clock_in_offline && <span className="badge" style={{ marginLeft: 6 }}>Offline</span>}
                    {fixer && !locked && <button className="btn quiet" style={{ minHeight: 32, padding: '0 10px', marginLeft: 8 }} onClick={() => setFixing({ duty: d, field: 'clock_in_at' })}>Correct</button>}
                  </td>
                  <td>
                    {r.clock_out_at ? dubaiTime(r.clock_out_at) : '—'}
                    {r.clock_out_offline && <span className="badge" style={{ marginLeft: 6 }}>Offline</span>}
                    {fixer && !locked && r.clock_in_at && <button className="btn quiet" style={{ minHeight: 32, padding: '0 10px', marginLeft: 8 }} onClick={() => setFixing({ duty: d, field: 'clock_out_at' })}>Correct</button>}
                  </td>
                  <td className="num">{r.worked_minutes != null ? minutesText(r.worked_minutes) : '—'}</td>
                  <td>
                    <StateBadge row={row} />
                    {fixes.length > 0 && <div className="muted" style={{ fontSize: 14, marginTop: 4 }} title={fixes.map((f) => f.reason).join('\n')}>Corrected: {fixes[fixes.length - 1]!.reason}</div>}
                  </td>
                  {seesTrack && (
                    <td>
                      <LocationCell t={track.get(d.duty_id)} onOpen={async () => {
                        try { setOpen(await shiftTrack(supabase(), d.duty_id)); } catch (e) { setMsg({ error: (e as Error).message }); }
                      }} />
                    </td>
                  )}
                  <td>
                    {r.clock_in_at && can(p, 'owner', 'hr', 'operations') && (
                      <button className="btn quiet" style={{ minHeight: 32, padding: '0 10px' }} onClick={async () => {
                        const ev = await punchesFor(supabase(), d.duty_id);
                        const first = ev[0];
                        if (!first) return setMsg({ error: 'No selfie: this time was entered by the office.' });
                        window.open(await selfieLink(supabase(), first.selfie_path), '_blank', 'noopener');
                      }}>Selfie</button>
                    )}
                  </td>
                </tr>
              );
            })}
            {rows?.length === 0 && <tr><td colSpan={seesTrack ? 8 : 7} className="muted">No duties sent for this hotel on this day.</td></tr>}
            {!rows && <tr><td colSpan={seesTrack ? 8 : 7} className="muted">Loading</td></tr>}
          </tbody>
        </table>
      </div>
      {locked && <p className="muted">This day is signed off by the hotel, so it can no longer be corrected here. Later fixes go into the next payroll.</p>}

      {open && (
        <>
          <div className="back" style={{ background: 'rgba(16,32,28,0.3)' }} onClick={() => setOpen(null)} />
          <div className="pop" style={{ left: '50%', top: '12%', transform: 'translateX(-50%)', width: 480, maxHeight: '76vh', overflowY: 'auto' }}>
            <h3>{open.full_name}: location during shift</h3>
            <p className="muted" style={{ marginTop: 0 }}>
              {open.hotel_name}, duty {dubaiTime(open.starts_at)} to {dubaiTime(open.ends_at)}.
              Clock in {open.clock_in_at ? dubaiTime(open.clock_in_at) : '—'}, clock out {open.clock_out_at ? dubaiTime(open.clock_out_at) : open.live ? 'still on shift' : '—'}.
            </p>
            {open.last ? (
              <p>
                <b>{open.live ? 'Last location' : 'Last point'}:</b> {placeLine(open.last.distance_m, open.clock_radius_m)} at {dubaiTime(open.last.at)}
                {open.last.battery_pct != null && `, battery ${open.last.battery_pct}%`}.{' '}
                <a href={mapLink(open.last.lat, open.last.lng)} target="_blank" rel="noopener noreferrer">Open on map</a>
              </p>
            ) : <p className="muted">No location from the phone yet.</p>}
            <p className="muted">{open.points} points received, one every {open.every_minutes} minutes.</p>
            <table className="list">
              <thead><tr><th>Off</th><th>From</th><th>To</th><th className="num">How long</th></tr></thead>
              <tbody>
                {open.off.map((o) => (
                  <tr key={o.kind + o.from} title={o.hint}>
                    <td><b>{OFF_LABEL[o.kind]}</b><br /><span className="muted" style={{ fontSize: 14 }}>{o.hint}</span></td>
                    <td>{dubaiTime(o.from)}</td><td>{o.ongoing ? 'now' : dubaiTime(o.to)}</td><td className="num">{minutesShort(o.minutes)}</td>
                  </tr>
                ))}
                {open.off.length === 0 && <tr><td colSpan={4} className="muted">Location and internet were on all shift.</td></tr>}
              </tbody>
            </table>
            <p className="muted" style={{ fontSize: 14 }}>Times are to within a few minutes, because the phone sends a point every few minutes.</p>
            <div className="row"><button className="btn quiet" onClick={() => setOpen(null)}>Close</button></div>
          </div>
        </>
      )}

      {fixing && (
        <>
          <div className="back" style={{ background: 'rgba(16,32,28,0.3)' }} onClick={() => setFixing(null)} />
          <form className="pop" style={{ left: '50%', top: '25%', transform: 'translateX(-50%)', width: 420 }} onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const parsed = correctionInputSchema.safeParse({ field: fixing.field, time: fd.get('time'), reason: fd.get('reason') });
            if (!parsed.success) return setMsg({ error: firstIssue(parsed.error) });
            // A time before the duty's start on a night shift belongs to the next day.
            const startDay = fixing.duty.work_date;
            let at = dubaiMoment(startDay, parsed.data.time);
            if (new Date(at).getTime() < new Date(fixing.duty.starts_at).getTime() - 6 * 3600_000) at = dubaiMoment(addDays(startDay, 1), parsed.data.time);
            try {
              await correctAttendance(supabase(), fixing.duty.duty_id, parsed.data.field, at, parsed.data.reason);
              setFixing(null);
              setMsg({ ok: 'Corrected. The reason is kept in the change history.' });
              await load();
            } catch (x) { setMsg({ error: (x as Error).message }); setFixing(null); }
          }}>
            <h3>Correct {fixing.field === 'clock_in_at' ? 'clock-in' : 'clock-out'}: {fixing.duty.full_name}</h3>
            <p className="muted" style={{ marginTop: 0 }}>Duty {dubaiTime(fixing.duty.starts_at)} to {dubaiTime(fixing.duty.ends_at)}</p>
            <Field label="Correct time" name="time" type="time" required />
            <label className="field" style={{ marginTop: 12 }}>Reason (required, kept in the change history)<textarea name="reason" required minLength={5} /></label>
            <div className="row">
              <button className="btn dark" type="submit">Save correction</button>
              <button className="btn quiet" type="button" onClick={() => setFixing(null)}>Cancel</button>
            </div>
          </form>
        </>
      )}
    </>
  );
}
