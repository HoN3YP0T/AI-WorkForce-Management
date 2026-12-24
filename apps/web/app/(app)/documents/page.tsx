'use client';
import { useEffect, useState } from 'react';
import { documentsPage, type DocumentsPage as Data } from '@workforce/api';
import { DOC_LABELS, type DocType } from '@workforce/validation';
import { NewPapers } from '@/components/new-papers';
import { can, useProfile } from '@/components/session';
import { Pager } from '@/components/pager';
import { DateText, ExpiryBadge, Select } from '@/components/ui';
import { Person } from '@/components/person';
import { supabase } from '@/lib/supabase';

const PAGE = 50;

export default function DocumentsPage() {
  const p = useProfile();
  const [turn, setTurn] = useState(0);
  const [data, setData] = useState<Data | null>(null);
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [page, setPage] = useState(0);
  const [within, setWithin] = useState(90);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    const t = setTimeout(() => documentsPage(supabase(), { days: within, search, type }, page, PAGE)
      .then((d) => { if (!stale) { setData(d); setError(null); } }).catch((e) => { if (!stale) setError(e.message); }), 200);
    return () => { stale = true; clearTimeout(t); };
  }, [within, search, type, page, turn]);
  const change = (set: () => void) => { set(); setPage(0); };
  const rows = data?.rows;

  return (
    <>
      <div className="head">
        <div><h1>Documents to renew</h1><p>Staff are reminded at 90, 60, 30 and 7 days. They send a photo of the new paper, and you confirm it here.</p></div>
      </div>
      {can(p, 'owner', 'hr') && <NewPapers onDone={() => setTurn((x) => x + 1)} />}
      <div className="stats">
        <div className={`stat ${data?.expired ? 'bad' : 'good'}`}><div className="label">Expired</div><div className="big">{data?.expired ?? '–'}</div><div className="sub">Cannot be given duties</div></div>
        <div className="stat sun"><div className="label">Within 30 days</div><div className="big">{data?.in_30 ?? '–'}</div><div className="sub">Renew now</div></div>
        {within > 30 && <div className="stat"><div className="label">31 to {within} days</div><div className="big">{data?.later ?? '–'}</div><div className="sub">Plan ahead</div></div>}
      </div>
      <div className="card">
        <div className="form" style={{ marginBottom: 12 }}>
          <label className="field">Search<input value={search} onChange={(e) => change(() => setSearch(e.target.value))} placeholder="Name or staff no" /></label>
          <Select label="Document" value={type} onChange={(e) => change(() => setType(e.target.value))}
            options={[{ value: '', label: 'Every document' }, ...(Object.keys(DOC_LABELS) as DocType[]).map((k) => ({ value: k, label: DOC_LABELS[k] }))]} />
          <Select label="Show" value={String(within)} onChange={(e) => change(() => setWithin(Number(e.target.value)))}
            options={[{ value: '7', label: 'Next 7 days' }, { value: '30', label: 'Next 30 days' }, { value: '60', label: 'Next 60 days' }, { value: '90', label: 'Next 90 days' }]} />
        </div>
        {error && <p className="error">{error}</p>}
        <div className="scroll">
          <table className="list">
            <thead><tr><th>Name</th><th>Document</th><th>Expires</th><th>Status</th></tr></thead>
            <tbody>
              {rows?.map((r) => (
                <tr key={r.id}>
                  <td><Person name={r.full_name} href={`/staff/${r.employee_id}`}>{`ID ${r.staff_no}`}</Person></td>
                  <td>{DOC_LABELS[r.doc_type]}</td>
                  <td><DateText value={r.expires_on} /></td>
                  <td><ExpiryBadge daysLeft={r.days_left} /></td>
                </tr>
              ))}
              {rows?.length === 0 && <tr><td colSpan={4} className="muted">Nothing to renew in this period.</td></tr>}
            </tbody>
          </table>
        </div>
        <Pager page={page} size={PAGE} total={data?.total ?? 0} onPage={(n) => { setPage(n); window.scrollTo({ top: 0 }); }} />
      </div>
    </>
  );
}
