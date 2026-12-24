'use client';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { carryText, getPayslip, payLines, type Payslip } from '@workforce/api';
import { formatAed, formatDate } from '@workforce/validation';
import { supabase } from '@/lib/supabase';

/** One payslip, ready to print or save as PDF from the browser. */
export default function PayslipPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [s, setS] = useState<Payslip | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { getPayslip(supabase(), id).then(setS).catch((e) => setError(e.message)); }, [id]);
  if (error) return <p className="error">{error}</p>;
  if (!s) return <p className="muted">Loading</p>;
  const carry = carryText(s);
  return (
    <div className="slip">
      <div className="row no-print" style={{ marginBottom: 20 }}>
        <button className="btn quiet" onClick={() => router.back()}>Back</button>
        <button className="btn plain" onClick={() => window.print()}>Print or save as PDF</button>
      </div>
      <div className="card">
        <h1 style={{ marginTop: 0 }}>Payslip, {s.month_name}</h1>
        <dl className="facts">
          <div><dt>Name</dt><dd>{s.name}</dd></div>
          <div><dt>Staff no</dt><dd>{s.staff_no}</dd></div>
          <div><dt>Job</dt><dd>{s.job}</dd></div>
          <div><dt>Paid</dt><dd>{formatDate(s.paid_at.slice(0, 10))}</dd></div>
          {s.account_last4 && <div><dt>{s.pay_method === 'salary_card' ? 'Salary card' : 'Bank account'}</dt><dd>ending {s.account_last4}</dd></div>}
        </dl>
        <table className="list" style={{ marginTop: 20 }}>
          <tbody>
            {payLines(s).map((l, k) => (
              <tr key={k}>
                <td>{l.label}{l.note && <span className="note">{l.note}</span>}</td>
                <td className={l.sign === '-' ? 'warn' : ''}>{l.sign === '-' ? '− ' : l.sign === '+' ? '+ ' : ''}{formatAed(l.fils)}</td>
              </tr>
            ))}
            <tr className="total"><td>Paid</td><td>AED {formatAed(s.result.net_fils)}</td></tr>
          </tbody>
        </table>
        {carry && <p className="muted">{carry}</p>}
        {s.take_limit_note && <p className="muted">Note: {s.take_limit_note}.</p>}
      </div>
    </div>
  );
}
