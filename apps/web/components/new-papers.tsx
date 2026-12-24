'use client';
import { useCallback, useEffect, useState } from 'react';
import { decidePaper, documentLink, papersWaiting, type PaperWaiting } from '@workforce/api';
import { DOC_LABELS, daysBetween, dubaiToday, formatDate } from '@workforce/validation';
import { Person } from '@/components/person';
import { supabase } from '@/lib/supabase';

/** New visas, IDs and cards sent by staff as photos. Check the date on the photo and confirm. */
export function NewPapers({ onDone }: { onDone: () => void }) {
  const [list, setList] = useState<PaperWaiting[] | null>(null);
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  const load = useCallback(() => papersWaiting(supabase()).then(setList), []);
  useEffect(() => { load().catch((e) => setMsg({ error: e.message })); }, [load]);
  if (!list?.length) return msg.ok ? <p className="ok" role="status">✓ {msg.ok}</p> : msg.error ? <p className="error" role="alert">⚠ {msg.error}</p> : null;
  return (
    <section className="card" style={{ marginBottom: 20 }}>
      <h2>{list.length} new {list.length === 1 ? 'paper' : 'papers'} to confirm</h2>
      <p className="muted">Sent by staff from their phone. Check that the date matches the photo; you can correct it.</p>
      {msg.ok && <p className="ok" role="status">✓ {msg.ok}</p>}
      {msg.error && <p className="error" role="alert">⚠ {msg.error}</p>}
      <ul className="papers">
        {list.slice(0, 12).map((x) => <Paper key={x.id} x={x} onDone={async (ok) => { setMsg({ ok }); await load(); onDone(); }} onError={(error) => setMsg({ error })} />)}
      </ul>
      {list.length > 12 && <p className="muted small">{list.length - 12} more after these.</p>}
    </section>
  );
}

function Paper({ x, onDone, onError }: { x: PaperWaiting; onDone: (ok: string) => Promise<void>; onError: (m: string) => void }) {
  const [photo, setPhoto] = useState<string | null>(null);
  const [expires, setExpires] = useState(x.expires_on);
  const [back, setBack] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { documentLink(supabase(), x.file_path).then(setPhoto).catch(() => {}); }, [x.file_path]);
  const answer = async (approve: boolean) => {
    setBusy(true);
    try {
      await decidePaper(supabase(), x.id, approve, { expires, note });
      await onDone(approve ? `${x.full_name}: ${DOC_LABELS[x.doc_type]} saved, runs out on ${formatDate(expires)}.` : `${x.full_name} was asked to send it again.`);
    } catch (e) { onError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  const left = x.old_expires_on ? daysBetween(dubaiToday(), x.old_expires_on) : null;
  return (
    <li>
      {photo ? <a href={photo} target="_blank" rel="noreferrer" className="shot"><img src={photo} alt={`${DOC_LABELS[x.doc_type]} of ${x.full_name}`} /></a> : <span className="shot" />}
      <div className="what">
        <Person name={x.full_name} href={`/staff/${x.employee_id}`}>{DOC_LABELS[x.doc_type]}{x.number ? `, ${x.number}` : ''}</Person>
        <span className={left != null && left < 0 ? 'warn' : 'muted'}>{left == null ? 'No old one saved' : left < 0 ? `The old one ran out on ${formatDate(x.old_expires_on!)}` : left === 0 ? 'The old one runs out today' : `The old one runs out in ${left} ${left === 1 ? 'day' : 'days'}`}</span>
        <label className="field">New date<input type="date" value={expires} min={dubaiToday()} onChange={(e) => setExpires(e.target.value)} /></label>
        {back && <label className="field">What is wrong?<input autoFocus value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="The photo is not clear" /></label>}
        <div className="row">
          {!back && <button className="btn dark" disabled={busy || !expires} onClick={() => answer(true)}>Confirm</button>}
          {back ? <><button className="btn dark" disabled={busy || note.trim().length < 3} onClick={() => answer(false)}>Send back</button><button className="btn quiet" onClick={() => setBack(false)}>Cancel</button></>
            : <button className="btn quiet" disabled={busy} onClick={() => setBack(true)}>Not right</button>}
        </div>
      </div>
    </li>
  );
}
