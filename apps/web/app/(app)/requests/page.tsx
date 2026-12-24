'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Fragment, Suspense, useCallback, useEffect, useState } from 'react';
import {
  REQUEST_KIND_LABELS, STATUS_LABELS, approveRequests, decideRequest, describeMyRequest, describeRequest, markThreadRead, officeThreads,
  replyMessage, requestFileLink, requestsAnswered, requestsWaiting, threadMessages, decideShiftClaim, shiftClaimsWaiting,
  type AnsweredRequest, type ChatMessage, type ShiftClaim, type Thread, type WaitingRequest,
} from '@workforce/api';
import { dubaiDate, dubaiTime, dubaiToday, formatDate, longDay } from '@workforce/validation';
import { ask } from '@/components/ask';
import { can, useProfile } from '@/components/session';
import { Person } from '@/components/person';
import { supabase } from '@/lib/supabase';

type Tab = 'waiting' | 'shifts' | 'answered' | 'messages';

function when(at: string) {
  return dubaiDate(at) === dubaiToday() ? dubaiTime(at) : formatDate(dubaiDate(at)).replace(/ \d{4}$/, '');
}

function RequestsInner() {
  const p = useProfile();
  const params = useSearchParams();
  const [tab, setTab] = useState<Tab>((params.get('tab') as Tab) || 'waiting');
  const [waiting, setWaiting] = useState<WaitingRequest[] | null>(null);
  const [answered, setAnswered] = useState<AnsweredRequest[]>([]);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [claims, setClaims] = useState<ShiftClaim[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [bulk, setBulk] = useState<{ busy: boolean; msg?: string }>({ busy: false });
  const [off, setOff] = useState<Set<string>>(new Set()); // ready requests the office unticked
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    const db = supabase();
    const [w, a, t, c] = await Promise.all([requestsWaiting(db), requestsAnswered(db, 40), officeThreads(db, 100), shiftClaimsWaiting(db).catch(() => [] as ShiftClaim[])]);
    setClaims(c);
    setWaiting(w);
    setAnswered(a);
    setThreads(t);
  }, []);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);
  // New requests come in while the page is open, so look again every minute.
  useEffect(() => { const h = setInterval(() => { if (!document.hidden) load().catch(() => {}); }, 60_000); return () => clearInterval(h); }, [load]);

  if (error) return <p className="error">{error}</p>;
  if (!waiting) return <p className="muted">Loading</p>;
  const unread = threads.reduce((a, x) => a + x.unread, 0);
  // Nothing to check: the right person can decide, no rule or limit is in the way, and no hotel is left short.
  const isReady = (r: WaitingRequest) => { const c = describeRequest(r); return r.can_decide && !c.warn && !c.blocked && !c.needsOverride; };
  const ready = waiting.filter(isReady);
  const look = waiting.filter((r) => !isReady(r));
  const ticked = ready.filter((r) => !off.has(r.id));
  const approveTicked = async () => {
    if (!(await ask(`Approve ${ticked.length} ${ticked.length === 1 ? 'request' : 'requests'}?`, 'Approve'))) return;
    setBulk({ busy: true });
    try {
      const res = await approveRequests(supabase(), ticked);
      const name = (id: string) => ticked.find((r) => r.id === id)?.full_name ?? '';
      setBulk({ busy: false, msg: `✓ Approved ${res.done}.${res.failed.length ? ` Not approved: ${res.failed.map((f) => `${name(f.id)}: ${f.reason}`).join('; ')}` : ''}` });
    } catch (e) { setBulk({ busy: false, msg: `⚠ ${e instanceof Error ? e.message : String(e)}` }); }
    await load();
  };

  return (
    <>
      <div className="head">
        <div>
          <h1>Requests</h1>
          <p>Leave, advances, swaps and time fixes. Each shows its effect before you decide.</p>
        </div>
      </div>
      <div className="tabs">
        <button className={tab === 'waiting' ? 'on' : ''} onClick={() => setTab('waiting')}>Waiting ({waiting.length})</button>
        <button className={tab === 'shifts' ? 'on' : ''} onClick={() => setTab('shifts')}>Shift requests ({claims.length})</button>
        <button className={tab === 'answered' ? 'on' : ''} onClick={() => setTab('answered')}>Answered</button>
        <button className={tab === 'messages' ? 'on' : ''} onClick={() => setTab('messages')}>Messages{unread ? ` (${unread} new)` : ''}</button>
      </div>

      {tab === 'waiting' && (
        <>
          {bulk.msg && <p className={bulk.msg.startsWith('⚠') ? 'error' : 'ok'} role="status">{bulk.msg}</p>}
          {ready.length > 0 && (
            <div className="card table-card" style={{ marginBottom: 28 }}>
              <div className="cardhead">
                <div><h2>{ready.length} ready to approve</h2><p className="muted">Within the rules and limits, and no hotel is left short.</p></div>
                <button className="btn primary" disabled={bulk.busy || ticked.length === 0} onClick={approveTicked}>{bulk.busy ? 'Approving…' : `Approve ${ticked.length}`}</button>
              </div>
              <div className="scroll">
                <table className="list tight ready">
                  <tbody>
                    {ready.map((r) => {
                      const c = describeRequest(r);
                      return (
                        <Fragment key={r.kind + r.id}>
                          <tr>
                            <td style={{ width: 40 }}><input type="checkbox" aria-label={`Approve ${r.full_name}`} checked={!off.has(r.id)}
                              onChange={() => setOff((x) => { const n = new Set(x); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; })} /></td>
                            <td><Person name={r.full_name} href={`/staff/${r.employee_id}`}>{c.line}</Person></td>
                            <td><b>{c.ask}</b></td>
                            <td className="muted">{c.check}</td>
                            <td className="num"><button className="btn quiet" style={{ minHeight: 40, padding: '0 14px' }} onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? 'Close' : 'Open'}</button></td>
                          </tr>
                          {open === r.id && <tr><td colSpan={5}><RequestCard r={r} isOwner={can(p, 'owner')} onDone={load} /></td></tr>}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {look.length > 0 && <h2 style={{ marginBottom: 14 }}>{look.length} to look at</h2>}
          {look.map((r) => <RequestCard key={r.kind + r.id} r={r} isOwner={can(p, 'owner')} onDone={load} />)}
          {waiting.length === 0 && <div className="card"><p className="muted">Nothing is waiting for you.</p></div>}
        </>
      )}

      {tab === 'shifts' && (
        <>
          <p className="muted">Staff asked for these empty places in MyWorkforce. Giving the shift sends them the duty.</p>
          {claims.map((c) => <ClaimCard key={c.id} c={c} canDecide={can(p, 'owner', 'operations')} onDone={load} />)}
          {claims.length === 0 && <div className="card"><p className="muted">No shift requests waiting.</p></div>}
        </>
      )}

      {tab === 'answered' && (
        <div className="card table-card scroll">
          <table className="list">
            <thead><tr><th>Staff</th><th>Request</th><th>Answer</th><th>By</th><th>When</th></tr></thead>
            <tbody>
              {answered.map((a) => (
                <tr key={a.kind + a.id}>
                  <td><Person name={a.full_name} href={`/staff/${a.employee_id}`} /></td>
                  <td>{describeMyRequest(a)}</td>
                  <td>{a.status === 'approved' ? '✓ ' : '✕ '}{STATUS_LABELS[a.status]}{a.decision_note ? `: ${a.decision_note}` : ''}</td>
                  <td>{a.decided_by_name ?? '—'}</td>
                  <td>{a.decided_at ? when(a.decided_at) : '—'}</td>
                </tr>
              ))}
              {answered.length === 0 && <tr><td colSpan={5} className="muted">Nothing answered yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'messages' && <Messages threads={threads} onChange={load} />}
    </>
  );
}

function ClaimCard({ c, canDecide, onDone }: { c: ShiftClaim; canDecide: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const full = c.still_missing === 0;
  const decide = async (approve: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const r = await decideShiftClaim(supabase(), c.id, approve);
      setMsg(approve ? `✓ Shift given and sent${r.others_declined ? `. ${r.others_declined} others told it is filled` : ''}` : '✕ Declined');
      setTimeout(onDone, 2000);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2><Link href={`/staff/${c.employee_id}`} style={{ textDecoration: 'none' }}>{c.full_name}</Link> <span className="badge">Extra shift</span></h2>
        <h2>{dubaiTime(c.starts_at)} – {dubaiTime(c.ends_at)}</h2>
      </div>
      <p style={{ fontSize: 18, margin: '10px 0' }}>{`${c.hotel_name}, ${c.department}, ${longDay(c.work_date)}`}</p>
      {c.note && <p className="muted">"{c.note}"</p>}
      <p style={{ fontSize: 18, fontWeight: 600 }} className={c.problem || full ? 'warn' : ''}>
        {c.problem ? `⚠ ${c.problem}` : full ? '⚠ This shift is already full' : `✓ Fits. ${c.still_missing} ${c.still_missing === 1 ? 'place' : 'places'} still empty`}</p>
      {msg ? <p className="ok">{msg}</p> : canDecide ? (
        <div className="row">
          <button className="btn plain" disabled={busy} onClick={() => decide(false)}>Decline</button>
          <button className="btn dark" disabled={busy || c.blocked || full} onClick={() => decide(true)}>Give the shift</button>
        </div>
      ) : <p className="muted">The owner or operations decides this one.</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function RequestCard({ r, isOwner, onDone }: { r: WaitingRequest; isOwner: boolean; onDone: () => void }) {
  const c = describeRequest(r);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const file: string | undefined = r.effect.attachment_path ?? r.effect.signature_path ?? undefined;
  const canApprove = r.can_decide && !c.blocked && (!c.needsOverride || (isOwner && reason.trim().length >= 5));

  const decide = async (approve: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const res = await decideRequest(supabase(), r.kind, r.id, approve, { note: note.trim() || undefined, overrideReason: approve ? reason.trim() || undefined : undefined });
      let msg = approve ? '✓ Approved' : '✕ Declined';
      if (res.duties_removed) msg += `. ${res.duties_removed} ${res.duties_removed === 1 ? 'duty' : 'duties'} taken off the roster`;
      if (res.short?.length) msg += `. Posts to fill: ${res.short.map((s) => `${s.hotel} ${formatDate(s.work_date).replace(/ \d{4}$/, '')}`).join(', ')}`;
      setResult(msg);
      setTimeout(onDone, 2500);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2><Link href={`/staff/${r.employee_id}`} style={{ textDecoration: 'none' }}>{c.name}</Link> <span className="badge">{REQUEST_KIND_LABELS[r.kind]}</span></h2>
        <h2>{c.ask}</h2>
      </div>
      <p style={{ fontSize: 18, margin: '10px 0' }}>{c.fact}</p>
      <p style={{ fontSize: 18, fontWeight: 600, margin: '10px 0' }} className={c.warn ? 'warn' : ''}>{c.warn ? '⚠ ' : '✓ '}{c.check}</p>
      {r.kind === 'leave' && r.effect.duties?.length > 0 && (
        <p className="muted">Duties on those days: {r.effect.duties.map((d: { work_date: string; hotel_short: string; starts_at: string }) =>
          `${formatDate(d.work_date).replace(/ \d{4}$/, '')} ${d.hotel_short} ${dubaiTime(d.starts_at)}`).join(', ')}. Approving takes them off the roster.</p>
      )}
      <p className="muted" style={{ fontSize: 14 }}>Asked {when(r.created_at)}, staff no {r.staff_no}</p>
      {file && <button className="btn quiet" onClick={async () => window.open(await requestFileLink(supabase(), file), '_blank', 'noopener')}>
        {r.kind === 'advance' ? 'See the signature' : 'See the photo'}</button>}
      {result ? <p className="ok">{result}</p> : !r.can_decide ? (
        <p className="muted">{r.kind === 'advance' ? 'Above your approval limit. The owner decides.' : 'You cannot decide this one.'}</p>
      ) : (
        <>
          <div className="form" style={{ marginTop: 14 }}>
            <label className="field">Note to the staff member (optional)<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></label>
            {c.needsOverride && isOwner && (
              <label className="field">Your reason to go over the planning limit<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            )}
          </div>
          {c.needsOverride && !isOwner && <p className="muted">Only the owner can approve this, with a written reason.</p>}
          {error && <p className="error">{error}</p>}
          <div className="row" style={{ marginTop: 14 }}>
            <button className="btn plain" style={{ border: '1.5px solid var(--line)' }} disabled={busy} onClick={() => decide(false)}>Decline</button>
            <button className="btn dark" disabled={busy || !canApprove} onClick={() => decide(true)}>Approve</button>
          </div>
        </>
      )}
    </div>
  );
}

function Messages({ threads, onChange }: { threads: Thread[]; onChange: () => void }) {
  const [open, setOpen] = useState<Thread | null>(threads[0] ?? null);
  const [msgs, setMsgs] = useState<ChatMessage[]>([]);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const show = useCallback(async (t: Thread) => {
    setOpen(t);
    const db = supabase();
    const m = await threadMessages(db, t.thread_id);
    setMsgs(m);
    if (m.some((x) => !x.from_office && !x.read_at)) await markThreadRead(db, t.thread_id);
  }, []);
  useEffect(() => { if (open) show(open).catch((e) => setError(e.message)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!threads.length) return <div className="card"><p className="muted">No messages from staff yet.</p></div>;
  return (
    <div className="msgs">
      <div className="card mini" style={{ padding: '12px 24px' }}>
        {threads.map((t) => (
          <div key={t.thread_id} className="item" style={{ cursor: 'pointer', fontWeight: open?.thread_id === t.thread_id ? 700 : 400 }} onClick={() => show(t)}>
            <div>
              <b>{t.unread ? '● ' : ''}{t.full_name}</b>
              <span className="sub">{t.kind === 'private_owner' ? '🔒 Private report · ' : ''}{(t.last_body ?? '').slice(0, 60)}</span>
            </div>
            <div className="end">{when(t.last_message_at)}</div>
          </div>
        ))}
      </div>
      {open && (
        <div className="card">
          <h2>{open.full_name}</h2>
          <p className="muted">{open.kind === 'private_owner' ? '🔒 Private report: only the owner can read this.' : `Staff no ${open.staff_no}. Office staff can read this conversation.`}</p>
          <div style={{ display: 'grid', gap: 10, margin: '16px 0' }}>
            {msgs.map((m) => (
              <div key={m.id} style={{ justifySelf: m.from_office ? 'end' : 'start', maxWidth: '80%' }}>
                <div style={{ background: m.from_office ? 'var(--main)' : 'var(--bg)', color: m.from_office ? 'var(--on-main)' : 'var(--text)', borderRadius: 18, padding: '12px 16px' }}>{m.body}</div>
                <div className="muted" style={{ fontSize: 13, textAlign: m.from_office ? 'right' : 'left' }}>{m.from_office ? 'Office' : open.full_name.split(' ')[0]}, {when(m.created_at)}</div>
              </div>
            ))}
          </div>
          <label className="field">Reply<textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} /></label>
          {error && <p className="error">{error}</p>}
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn dark" disabled={busy || !body.trim()} onClick={async () => {
              setBusy(true);
              setError(null);
              try { await replyMessage(supabase(), open.thread_id, body); setBody(''); await show(open); onChange(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
              setBusy(false);
            }}>Send reply</button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function RequestsPage() {
  return <Suspense fallback={<p className="muted">Loading</p>}><RequestsInner /></Suspense>;
}
