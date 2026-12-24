'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { listHotels, listJobRoles, messageReads, messageStaff, remindMessage, staffIds, type Hotel, type JobRole, type MessageRead } from '@workforce/api';
import { dubaiDate, dubaiTime, formatDate } from '@workforce/validation';
import { ask } from '@/components/ask';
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
  const [hotelIds, setHotelIds] = useState<Set<string>>(new Set());
  // Today can bring words that are already written.
  const [title, setTitle] = useState((params.get('title') ?? '').slice(0, 80));
  const [body, setBody] = useState((params.get('body') ?? '').slice(0, 1000));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  const [past, setPast] = useState<MessageRead[]>([]);

  useEffect(() => {
    const db = supabase();
    Promise.all([listJobRoles(db), listHotels(db, { activeOnly: true }), messageReads(db)])
      .then(([j, h, g]) => { setJobs(j); setHotels(h); setPast(g); })
      .catch((e) => setMsg({ error: e.message }));
  }, []);
  // The database works out who is in the group, so it is right for any number of staff.
  useEffect(() => {
    if (who === 'picked') return setTo(pickedIds);
    let stale = false;
    setTo(null);
    const db = supabase();
    const ask = who === 'all' ? staffIds(db, {}) : Promise.all(who === 'hotel' ? [...hotelIds].map((hotelId) => staffIds(db, { hotelId }))
      : [...jobIds].map((jobId) => staffIds(db, { jobId }))).then((x) => [...new Set(x.flat())]);
    ask.then((ids) => { if (!stale) setTo(ids); }).catch((e) => { if (!stale) setMsg({ error: e.message }); });
    return () => { stale = true; };
  }, [who, hotelIds, jobIds, pickedIds]);

  if (!can(p, 'owner', 'hr', 'operations')) return <p className="error">Only the owner, HR or operations can message staff.</p>;
  const count = (to?.length ?? 0).toLocaleString('en-US');

  return (
    <div style={{ maxWidth: 940 }}>
      <div className="head"><div><p style={{ margin: 0 }}><Link href="/staff">Staff</Link></p><h1>Message a group</h1><p>It shows in their MyWorkforce.</p></div></div>
      <div className="card" style={{ marginBottom: 20 }}>
        <h2>Who gets it</h2>
        <div className="pickrow" style={{ marginTop: 12 }}>
          {pickedIds.length > 0 && <button className={who === 'picked' ? 'on' : ''} onClick={() => setWho('picked')}>{`The ${pickedIds.length} picked`}</button>}
          <button className={who === 'all' ? 'on' : ''} onClick={() => setWho('all')}>All staff</button>
          <button className={who === 'job' ? 'on' : ''} onClick={() => setWho('job')}>By job</button>
          <button className={who === 'hotel' ? 'on' : ''} onClick={() => setWho('hotel')}>At a hotel this week</button>
        </div>
        {who === 'job' && <Chips list={jobs} on={jobIds} set={setJobIds} />}
        {who === 'hotel' && <Chips list={hotels} on={hotelIds} set={setHotelIds} />}
        <p className="ok">{to ? `${count} ${to.length === 1 ? 'person' : 'people'} will get it` : 'Counting'}</p>
        <div style={{ display: 'grid', gap: 14 }}>
          <label className="field">Title<input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="For example: Uniform check on Friday" /></label>
          <label className="field">Message<textarea value={body} maxLength={1000} rows={5} onChange={(e) => setBody(e.target.value)} /></label>
        </div>
        <button className="btn dark" style={{ marginTop: 14 }} disabled={busy || !to?.length || title.trim().length < 2 || body.trim().length < 2} onClick={async () => {
          if (!to || (to.length > 50 && !(await ask(`Send this message to ${count} staff?`, 'Send')))) return;
          setBusy(true);
          setMsg({});
          try {
            const r = await messageStaff(supabase(), to, title, body);
            setMsg({ ok: `✓ Sent to ${r.staff}. ${r.reached} of them have MyWorkforce and see it now.` });
            setTitle('');
            setBody('');
            setPast(await messageReads(supabase()));
          } catch (e) { setMsg({ error: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); }
        }}>{busy ? 'Sending…' : `Send to ${count}`}</button>
        {msg.ok && <p className="ok">{msg.ok}</p>}
        {msg.error && <p className="error">⚠ {msg.error}</p>}
      </div>
      {past.length > 0 && (
        <div className="card table-card">
          <table className="list">
            <thead><tr><th>Sent before</th><th>When</th><th>Read by</th><th /></tr></thead>
            <tbody>{past.map((m) => <Past key={m.id} m={m} onRemind={async () => {
              setMsg({});
              try { const n = await remindMessage(supabase(), m.id); setMsg({ ok: `✓ Reminded ${n} ${n === 1 ? 'person' : 'people'}.` }); setPast(await messageReads(supabase())); }
              catch (e) { setMsg({ error: e instanceof Error ? e.message : String(e) }); }
            }} />)}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Chips({ list, on, set }: { list: { id: string; name: string }[]; on: Set<string>; set: (f: (x: Set<string>) => Set<string>) => void }) {
  return (
    <div className="pickrow" style={{ marginTop: 12 }}>
      {list.map((j) => <button key={j.id} className={on.has(j.id) ? 'on soft' : ''} aria-pressed={on.has(j.id)}
        onClick={() => set((x) => { const n = new Set(x); if (n.has(j.id)) n.delete(j.id); else n.add(j.id); return n; })}>{j.name}</button>)}
    </div>
  );
}

/** One message sent before: how many have read it, who has not, and one reminder for them. */
function Past({ m, onRemind }: { m: MessageRead; onRemind: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const left = m.reached_count - m.read_count;
  const recent = !!m.reminded_at && Date.now() - new Date(m.reminded_at).getTime() < 3600_000;
  return (
    <tr>
      <td><b>{m.title}</b><div className="muted small">{m.body}</div>
        {open && <div className="small" style={{ marginTop: 8 }}><b>Not read: </b>{m.unread.join(', ')}{left > m.unread.length ? ` and ${left - m.unread.length} more` : ''}</div>}</td>
      <td>{formatDate(dubaiDate(m.created_at)).replace(/ \d{4}$/, '')}, {dubaiTime(m.created_at)}</td>
      <td><span className="placebar"><span>{m.read_count.toLocaleString('en-US')} of {m.reached_count.toLocaleString('en-US')}</span><i><i style={{ width: `${m.reached_count ? (m.read_count / m.reached_count) * 100 : 0}%` }} /></i></span>
        {left > 0 && <button className="linklike small" onClick={() => setOpen(!open)}>{open ? 'Hide names' : `${left} not read`}</button>}</td>
      <td className="num">{left > 0 && <button className="btn quiet" disabled={busy || recent} title={recent ? 'Reminded less than an hour ago' : undefined}
        onClick={async () => { setBusy(true); await onRemind(); setBusy(false); }}>{recent ? 'Reminded' : `Remind ${left}`}</button>}</td>
    </tr>
  );
}

export default function MessagePage() {
  return <Suspense fallback={<p className="muted">Loading</p>}><MessageInner /></Suspense>;
}
