'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { listExpiring, type ExpiryRow } from '@workforce/api';
import { DOC_LABELS } from '@workforce/validation';
import { DateText, ExpiryBadge, Select } from '@/components/ui';
import { supabase } from '@/lib/supabase';

export default function DocumentsPage() {
  const [rows, setRows] = useState<ExpiryRow[] | null>(null);
  const [within, setWithin] = useState(90);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { listExpiring(supabase(), within).then(setRows).catch((e) => setError(e.message)); }, [within]);

  const expired = rows?.filter((r) => r.days_left < 0).length ?? 0;
  const in30 = rows?.filter((r) => r.days_left >= 0 && r.days_left <= 30).length ?? 0;
  const in90 = rows?.filter((r) => r.days_left > 30).length ?? 0;

  return (
    <>
      <div className="head">
        <div><h1>Documents to renew</h1><p>Alerts go to HR, the owner and the staff member at 90, 60, 30 and 7 days.</p></div>
      </div>
      <div className="stats">
        <div className="stat dark"><div className="label">Expired</div><div className="big">{expired}</div><div className="sub">Cannot be given duties</div></div>
        <div className="stat"><div className="label">Within 30 days</div><div className="big">{in30}</div><div className="sub">Renew now</div></div>
        <div className="stat"><div className="label">31 to {within} days</div><div className="big">{in90}</div><div className="sub">Plan ahead</div></div>
      </div>
      <div className="card">
        <div className="form" style={{ marginBottom: 12, maxWidth: 300 }}>
          <Select label="Show" value={String(within)} onChange={(e) => setWithin(Number(e.target.value))}
            options={[{ value: '7', label: 'Next 7 days' }, { value: '30', label: 'Next 30 days' }, { value: '60', label: 'Next 60 days' }, { value: '90', label: 'Next 90 days' }]} />
        </div>
        {error && <p className="error">{error}</p>}
        <div className="scroll">
          <table className="list">
            <thead><tr><th>Name</th><th>Staff no</th><th>Document</th><th>Expires</th><th>Status</th></tr></thead>
            <tbody>
              {rows?.map((r) => (
                <tr key={r.id}>
                  <td><Link href={`/staff/${r.employee_id}`}>{r.full_name}</Link></td>
                  <td>{r.staff_no}</td>
                  <td>{DOC_LABELS[r.doc_type]}</td>
                  <td><DateText value={r.expires_on} /></td>
                  <td><ExpiryBadge daysLeft={r.days_left} /></td>
                </tr>
              ))}
              {rows?.length === 0 && <tr><td colSpan={5} className="muted">Nothing to renew in this period.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
