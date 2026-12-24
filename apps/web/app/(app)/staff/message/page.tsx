'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { listEmployees, listGroupMessages, listHotels, listJobRoles, messageStaff, staffAtHotel, type Employee, type GroupMessage, type Hotel, type JobRole } from '@workforce/api';
import { addDays, dubaiDate, dubaiToday, formatDate, weekStart } from '@workforce/validation';
import { can, useProfile } from '@/components/session';
import { supabase } from '@/lib/supabase';

type Who = 'all' | 'job' | 'hotel' | 'picked';

/** Message a group of staff. It shows in their MyWorkforce, like a message from the office. */
function MessageInner() {
  const p = useProfile();
  const params = useSearchParams();
  const pickedIds = useMemo(() => (params.get('ids') ?? '').split(',').filter(Boolean), [params]);
  const [who, setWho] = useState<Who>(pickedIds.length ? 'picked' : 'all');
  const [staff, setStaff] = useState<Employee[]>([]);
  const [jobs, setJobs] = useState<JobRole[]>([]);
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [jobIds, setJobIds] = useState<Set<string>>(new Set());
  const [hotelId, setHotelId] = useState('');
  const [hotelStaff, setHotelStaff] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  const [past, setPast] = useState<GroupMessage[]>([]);

  useEffect(() => {
    const db = supabase();
    Promise.all([listEmployees(db, { status: 'active' }), listJobRoles(db), listHotels(db, { activeOnly: true }), listGroupMessages(db)])
      .then(([e, j, h, g]) => { setStaff(e); setJobs(j); setHotels(h); setPast(g); setHotelId(h[0]?.id ?? ''); })
      .catch((e) => setMsg({ error: e.message }));
  }, []);
  useEffect(() => {
    if (who !== 'hotel' || !hotelId) return;
    const w = weekStart(dubaiToday());
    staffAtHotel(supabase(), hotelId, w, addDays(w, 6)).then(setHotelStaff).catch((e) => setMsg({ error: e.message }));
  }, [who, hotelId]);

  if (!can(p, 'owner', 'hr', 'operations')) return <p className="error">Only the owner, HR or operations can message staff.</p>;
  const to = who === 'all' ? staff.map((e) => e.id) : who === 'job' ? staff.filter((e) => jobIds.has(e.job_role_id)).map((e) => e.id) : who === 'hotel' ? hotelStaff : pickedIds;

  return (
    <div style={{ maxWidth: 820 }}>
      <div className="head"><div><p style={{ margin: 0 }}><Link href="/staff">Staff</Link></p><h1>Message a group</h1><p>It shows in their MyWorkforce.</p></div></div>
      <div className="card" style={{ marginBottom: 20 }}>
        <h2>Who gets it</h2>
        <div className="pickrow">
          {pickedIds.length > 0 && <button className={who === 'picked' ? 'on' : ''} onClick={() => setWho('picked')}>{`The ${pickedIds.length} picked`}</button>}
          <button className={who === 'all' ? 'on' : ''} onClick={() => setWho('all')}>All staff</button>
          <button className={who === 'job' ? 'on' : ''} onClick={() => setWho('job')}>By job</button>
          <button className={who === 'hotel' ? 'on' : ''} onClick={() => setWho('hotel')}>At a hotel this week</button>
        </div>
        {who === 'job' && (
          <div className="pickrow" style={{ marginTop: 12 }}>
            {jobs.map((j) => <button key={j.id} className={jobIds.has(j.id) ? 'on lime' : ''} aria-pressed={jobIds.has(j.id)}
              onClick={() => setJobIds((x) => { const n = new Set(x); if (n.has(j.id)) n.delete(j.id); else n.add(j.id); return n; })}>{j.name}</button>)}
          </div>
        )}
        {who === 'hotel' && (
          <div className="pickrow" style={{ marginTop: 12 }}>
            {hotels.map((h) => <button key={h.id} className={h.id === hotelId ? 'on lime' : ''} onClick={() => setHotelId(h.id)}>{h.short_name}</button>)}
          </div>
        )}
        <p className="ok">{`${to.length} ${to.length === 1 ? 'person' : 'people'} will get it`}</p>
        <div style={{ display: 'grid', gap: 14 }}>
          <label className="field">Title<input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="For example: Uniform check on Friday" /></label>
          <label className="field">Message<textarea value={body} maxLength={1000} rows={5} onChange={(e) => setBody(e.target.value)} /></label>
        </div>
        <button className="btn dark" style={{ marginTop: 14 }} disabled={busy || to.length === 0 || title.trim().length < 2 || body.trim().length < 2} onClick={async () => {
          setBusy(true);
          setMsg({});
          try {
            const r = await messageStaff(supabase(), to, title, body);
            setMsg({ ok: `✓ Sent to ${r.staff}. ${r.reached} of them have MyWorkforce and see it now.` });
            setTitle('');
            setBody('');
            setPast(await listGroupMessages(supabase()));
          } catch (e) { setMsg({ error: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); }
        }}>{`Send to ${to.length}`}</button>
        {msg.ok && <p className="ok">{msg.ok}</p>}
        {msg.error && <p className="error">⚠ {msg.error}</p>}
      </div>
      {past.length > 0 && (
        <div className="card table-card">
          <table className="list">
            <thead><tr><th>Sent before</th><th>When</th><th className="num">Staff</th></tr></thead>
            <tbody>{past.map((m) => <tr key={m.id}><td><b>{m.title}</b><div className="muted small">{m.body}</div></td><td>{formatDate(dubaiDate(m.created_at))}</td><td className="num">{m.staff_count}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function MessagePage() {
  return <Suspense fallback={<p className="muted">Loading</p>}><MessageInner /></Suspense>;
}
