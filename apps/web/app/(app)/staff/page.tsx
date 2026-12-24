'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { bulkStaffChange, listHotels, listJobRoles, staffIds, staffPage, type BulkChange, type Employee, type Hotel, type JobRole } from '@workforce/api';
import { WEEKDAY_SHORT, addDays, dubaiToday, isoWeekday } from '@workforce/validation';
import { ask } from '@/components/ask';
import { Pager } from '@/components/pager';
import { can, useProfile } from '@/components/session';
import { DateText, Select } from '@/components/ui';
import { savePicked } from '@/lib/picked';
import { Person } from '@/components/person';
import { supabase } from '@/lib/supabase';

const PAGE = 50;
type Action = '' | 'job_role' | 'pay_rise' | 'mark_left' | 'message';
const firstOfNextMonth = () => {
  const [y, m] = dubaiToday().split('-').map(Number);
  return m === 12 ? `${y! + 1}-01-01` : `${y}-${String(m! + 1).padStart(2, '0')}-01`;
};

export default function StaffPage() {
  const p = useProfile();
  const router = useRouter();
  const [data, setData] = useState<{ total: number; rows: Employee[] } | null>(null);
  const [page, setPage] = useState(0);
  const [job, setJob] = useState('');
  const [hotel, setHotel] = useState('');
  const [free, setFree] = useState('');
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'active' | 'left' | 'all'>('active');
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [jobs, setJobs] = useState<JobRole[]>([]);
  const [action, setAction] = useState<Action>('');
  const [jobId, setJobId] = useState('');
  const [from, setFrom] = useState(firstOfNextMonth());
  const [percent, setPercent] = useState('');
  const [amount, setAmount] = useState('');
  const [leftOn, setLeftOn] = useState(dubaiToday());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: string; failed: string[] } | null>(null);
  const canBulk = can(p, 'owner', 'hr', 'operations', 'accountant');
  const canGive = can(p, 'owner', 'operations');
  const today = dubaiToday();
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i)).map((d, i) => ({
    value: d, label: i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : `${WEEKDAY_SHORT[isoWeekday(d) - 1]} ${Number(d.slice(8))}`,
  }));

  const filter = { search, status, jobId: job, hotelId: hotel, freeOn: free };
  const asked = useRef(0);
  const load = async () => {
    const n = ++asked.current;
    try {
      const d = await staffPage(supabase(), filter, page, PAGE);
      if (n === asked.current) { setData(d); setError(null); } // an older answer never replaces a newer one
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  useEffect(() => {
    const t = setTimeout(load, data ? 200 : 0);
    return () => clearTimeout(t);
  }, [search, status, job, hotel, free, page]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    listJobRoles(supabase()).then(setJobs).catch(() => {});
    listHotels(supabase(), { activeOnly: true }).then(setHotels).catch(() => {});
  }, []);
  // A new search starts at the first page with nobody picked.
  const change = (set: () => void) => { set(); setPage(0); setPicked(new Set()); };
  const pickAll = async () => {
    try { setPicked(new Set(await staffIds(supabase(), filter))); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  const toggle = (id: string) => setPicked((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const shown = data?.rows ?? [];
  const total = data?.total ?? 0;
  const count = total.toLocaleString('en-US');
  const allOn = shown.length > 0 && shown.every((e) => picked.has(e.id));
  const actions: { value: Action; label: string; ok: boolean }[] = [
    { value: 'message', label: 'Send them a message', ok: can(p, 'owner', 'hr', 'operations') },
    { value: 'job_role', label: 'Change their job', ok: can(p, 'owner', 'hr') },
    { value: 'pay_rise', label: 'Give a pay rise', ok: can(p, 'owner', 'hr', 'accountant') },
    { value: 'mark_left', label: 'Mark as left', ok: can(p, 'owner', 'hr') },
  ];
  const valid = /^\d{4}-\d{2}-\d{2}$/;
  const ready = action === 'job_role' ? !!jobId
    : action === 'pay_rise' ? valid.test(from) && (Number(percent) > 0 || Number(amount) > 0)
    : action === 'mark_left' ? valid.test(leftOn) : false;

  const apply = async () => {
    const ids = [...picked];
    let change: BulkChange;
    if (action === 'job_role') change = { action, value: { job_role_id: jobId } };
    else if (action === 'pay_rise') change = { action, value: Number(percent) > 0 ? { from, percent: Number(percent) } : { from, amount_fils: Math.round(Number(amount) * 100) } };
    else if (action === 'mark_left') {
      if (!(await ask(`Mark ${ids.length} staff as left on ${leftOn}? Their duties after that day are cancelled.`, 'Mark as left'))) return;
      change = { action, value: { left_on: leftOn, reason } };
    } else return;
    setBusy(true);
    setResult(null);
    try {
      const r = await bulkStaffChange(supabase(), ids, change);
      setResult({ ok: `✓ Done for ${r.done} ${r.done === 1 ? 'person' : 'people'}.`, failed: r.failed.map((f) => `${f.name}: ${f.reason}`) });
      setPicked(new Set());
      setAction('');
      await load();
    } catch (e) { setResult({ ok: '', failed: [e instanceof Error ? e.message : String(e)] }); } finally { setBusy(false); }
  };

  return (
    <>
      <div className="head">
        <div>
          <h1>Staff</h1>
          <p>{data ? `${count} ${status === 'left' ? 'who have left' : status === 'all' ? 'in total' : 'working now'}${search.trim() || job || hotel || free ? ', matching your search' : ''}` : 'Loading'}</p>
        </div>
        <div className="row">
          {can(p, 'owner', 'hr', 'operations') && <Link className="btn plain" href="/staff/message">Message a group</Link>}
          {can(p, 'owner', 'hr') && <Link className="btn plain" href="/staff/import">Import from Excel</Link>}
          {can(p, 'owner', 'hr') && <Link className="btn primary" href="/staff/new">Add staff</Link>}
        </div>
      </div>
      {result && (
        <div className="card" style={{ marginBottom: 16 }}>
          {result.ok && <p className="ok">{result.ok}</p>}
          {result.failed.map((f, i) => <p key={i} className="error">⚠ {f}</p>)}
        </div>
      )}
      <div className="card">
        <div className="form five">
          <label className="field">
            Search
            <input value={search} onChange={(e) => change(() => setSearch(e.target.value))} placeholder="Name, staff no, phone or email" />
          </label>
          <Select label="Job" value={job} onChange={(e) => change(() => setJob(e.target.value))}
            options={[{ value: '', label: 'Every job' }, ...jobs.map((j) => ({ value: j.id, label: j.name }))]} />
          <Select label="Hotel this week" value={hotel} onChange={(e) => change(() => setHotel(e.target.value))}
            options={[{ value: '', label: 'Any hotel' }, ...hotels.map((h) => ({ value: h.id, label: h.name }))]} />
          <Select label="Free on" value={free} onChange={(e) => change(() => setFree(e.target.value))} options={[{ value: '', label: 'Any day' }, ...days]} />
          <Select label="Show" value={status} onChange={(e) => change(() => setStatus(e.target.value as typeof status))}
            options={[{ value: 'active', label: 'Working now' }, { value: 'left', label: 'Left the company' }, { value: 'all', label: 'Everyone' }]} />
        </div>
        {error && <p className="error">{error}</p>}
        {canGive && picked.size === 0 && shown.length > 0 && <p className="muted" style={{ marginTop: 0 }}>Tick people to give them a duty, send a message or change their record.</p>}
        {canBulk && allOn && total > picked.size && (
          <p className="ok">{`${picked.size} on this page picked.`} <button className="linklike" onClick={pickAll}>{`Pick all ${count}`}</button></p>
        )}
        <div className="scroll">
          <table className="list">
            <thead>
              <tr>
                {canBulk && <th style={{ width: 40 }}><input type="checkbox" aria-label="Pick all shown" checked={allOn}
                  onChange={() => setPicked(allOn ? new Set() : new Set([...picked, ...shown.map((e) => e.id)]))} /></th>}
                <th>Name</th><th>Job</th><th>Phone</th><th>Joined</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((e) => (
                <tr key={e.id}>
                  {canBulk && <td><input type="checkbox" aria-label={`Pick ${e.full_name}`} checked={picked.has(e.id)} onChange={() => toggle(e.id)} /></td>}
                  <td><Person name={e.full_name} href={`/staff/${e.id}`}>{`ID ${e.staff_no}`}</Person></td>
                  <td>{e.job_roles?.name}</td>
                  <td><a href={`tel:${e.phone?.replace(/\s/g, '')}`}>{e.phone}</a></td>
                  <td><DateText value={e.joined_on} /></td>
                  <td>{e.status === 'active' ? <span className="badge good">Working</span> : <span className="badge">Left</span>}</td>
                </tr>
              ))}
              {data?.rows.length === 0 && (<tr><td colSpan={6} className="muted">No staff found.</td></tr>)}
            </tbody>
          </table>
        </div>
        <Pager page={page} size={PAGE} total={total} onPage={(n) => { setPage(n); window.scrollTo({ top: 0 }); }} />
      </div>
      {picked.size > 0 && (
        <div className="bulkbar">
          <b>{picked.size.toLocaleString('en-US')} picked</b>
          {canGive && status === 'active' && <button className="btn primary" onClick={() => { savePicked([...picked]); router.push(`/staff/duty${free ? `?day=${free}` : ''}`); }}>Give a duty</button>}
          <select aria-label="What to do" value={action} onChange={(e) => {
            const v = e.target.value as Action;
            if (v === 'message') { savePicked([...picked]); router.push('/staff/message?picked=1'); return; }
            setAction(v);
          }}>
            <option value="">{canGive ? 'Something else' : 'Choose what to do'}</option>
            {actions.filter((a) => a.ok).map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
          </select>
          {action === 'job_role' && (
            <select aria-label="New job" value={jobId} onChange={(e) => setJobId(e.target.value)}>
              <option value="">New job</option>
              {jobs.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
            </select>
          )}
          {action === 'pay_rise' && (
            <>
              <label>From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
              <input aria-label="Rise in percent" placeholder="% rise" style={{ width: 90 }} value={percent} onChange={(e) => { setPercent(e.target.value); if (e.target.value) setAmount(''); }} />
              <span>or</span>
              <input aria-label="Rise in AED a month" placeholder="AED a month" style={{ width: 120 }} value={amount} onChange={(e) => { setAmount(e.target.value); if (e.target.value) setPercent(''); }} />
            </>
          )}
          {action === 'mark_left' && (
            <>
              <label>Last day <input type="date" value={leftOn} onChange={(e) => setLeftOn(e.target.value)} /></label>
              <input aria-label="Reason" placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
            </>
          )}
          <span style={{ flex: 1 }} />
          {action && <button className="btn plain" disabled={!ready || busy} onClick={apply}>{busy ? 'Working…' : 'Apply'}</button>}
          <button className="btn quiet" onClick={() => { setPicked(new Set()); setAction(''); }}>Clear</button>
        </div>
      )}
    </>
  );
}
