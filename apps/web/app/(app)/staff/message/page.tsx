'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { listGroupMessages, listHotels, listJobRoles, messageStaff, staffIds, type GroupMessage, type Hotel, type JobRole } from '@workforce/api';
import { dubaiDate, formatDate } from '@workforce/validation';
import { HotelPick } from '@/components/hotel-pick';
import { can, useProfile } from '@/components/session';
import { loadPicked } from '@/lib/picked';
import { supabase } from '@/lib/supabase';

type Who = 'all' | 'job' | 'hotel' | 'picked';

/** Message a group of staff. It shows in their MyWorkforce, like a message from the office. */
function MessageInner() {
  const p = useProfile();
  const params = useSearchParams();
  const pickedIds = useMemo(() => (params.get('picked') ? loadPicked() : []), [params]);
  const [who, setWho] = useState<Who>(pickedIds.length ? 'picked' : 'all');
  const [to, setTo] = useState<string[] | null>(null);
  const [jobs, setJobs] = useState<JobRole[]>([]);
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [jobIds, setJobIds] = useState<Set<string>>(new Set());
  const [hotelId, setHotelId] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  const [past, setPast] = useState<GroupMessage[]>([]);

  useEffect(() => {
    const db = supabase();
    Promise.all([listJobRoles(db), listHotels(db, { activeOnly: true }), listGroupMessages(db)])
      .then(([j, h, g]) => { setJobs(j); setHotels(h); setPast(g); setHotelId(h[0]?.id ?? ''); })
      .catch((e) => setMsg({ error: e.message }));
  }, []);
  // The database works out who is in the group, so it is right for any number of staff.
  useEffect(() => {
    if (who === 'picked') return setTo(pickedIds);
    if (who === 'hotel' && !hotelId) return setTo([]);
    let stale = false;
    setTo(null);
    const db = supabase();
    const ask = who === 'all' ? staffIds(db, {}) : who === 'hotel' ? staffIds(db, { hotelId })
      : Promise.all([...jobIds].map((jobId) => staffIds(db, { jobId }))).then((x) => x.flat());
    ask.then((ids) => { if (!stale) setTo(ids); }).catch((e) => { if (!stale) setMsg({ error: e.message }); });
    return () => { stale = true; };
  }, [who, hotelId, jobIds, pickedIds]);

  if (!can(p, 'owner', 'hr', 'operations')) return <p className="error">Only the owner, HR or operations can message staff.</p>;
  const count = (to?.length ?? 0).toLocaleString('en-US');

  return (
    <div style={{ maxWidth: 820 }}>
      <div className="head"><div><p style={{ margin: 0 }}><Link href="/staff">Staff</Link></p><h1>Message a group</h1><p>It shows in their MyWorkforce.</p></div></div>
      <div className="card" style={{ marginBottom: 20 }}>
        <h2>Who gets it</h2>
        <div className="pickrow" style={{ marginTop: 12 }}>
          {pickedIds.length > 0 && <button className={who === 'picked' ? 'on' : ''} onClick={() => setWho('picked')}>{`The ${pickedIds.length} picked`}</button>}
          <button className={who === 'all' ? 'on' : ''} onClick={() => setWho('all')}>All staff</button>
          <button className={who === 'job' ? 'on' : ''} onClick={() => setWho('job')}>By job</button>
          <button className={who === 'hotel' ? 'on' : ''} onClick={() => setWho('hotel')}>At a hotel this week</button>
        </div>
        {who === 'job' && (
          <div className="pickrow" style={{ marginTop: 12 }}>
            {jobs.map((j) => <button key={j.id} className={jobIds.has(j.id) ? 'on soft' : ''} aria-pressed={jobIds.has(j.id)}
              onClick={() => setJobIds((x) => { const n = new Set(x); if (n.has(j.id)) n.delete(j.id); else n.add(j.id); return n; })}>{j.name}</button>)}
          </div>
        )}
        {who === 'hotel' && (
          <div style={{ marginTop: 12 }}><HotelPick hotels={hotels} value={hotelId} onChange={setHotelId} /></div>
        )}
        <p className="ok">{to ? `${count} ${to.length === 1 ? 'person' : 'people'} will get it` : 'Counting'}</p>
        <div style={{ display: 'grid', gap: 14 }}>
          <label className="field">Title<input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="For example: Uniform check on Friday" /></label>
          <label className="field">Message<textarea value={body} maxLength={1000} rows={5} onChange={(e) => setBody(e.target.value)} /></label>
        </div>
        <button className="btn dark" style={{ marginTop: 14 }} disabled={busy || !to?.length || title.trim().length < 2 || body.trim().length < 2} onClick={async () => {
          if (!to || (to.length > 50 && !window.confirm(`Send this message to ${count} staff?`))) return;
          setBusy(true);
          setMsg({});
          try {
            const r = await messageStaff(supabase(), to, title, body);
            setMsg({ ok: `✓ Sent to ${r.staff}. ${r.reached} of them have MyWorkforce and see it now.` });
            setTitle('');
            setBody('');
            setPast(await listGroupMessages(supabase()));
          } catch (e) { setMsg({ error: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); }
        }}>{busy ? 'Sending…' : `Send to ${count}`}</button>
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
