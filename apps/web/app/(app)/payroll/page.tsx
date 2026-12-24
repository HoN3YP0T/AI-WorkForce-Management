'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import writeXlsxFile from 'write-excel-file/browser';
import {
  dueLine, issueText, lineStatus, monthName, payrollCalculate, payrollMarkPaid, payrollMonths, payrollSetTakeBack, payrollView,
  type PayrollLine, type PayrollMonth, type PayrollView,
} from '@workforce/api';
import { dubaiToday, formatAed, formatDate } from '@workforce/validation';
import { can, useProfile } from '@/components/session';
import { supabase } from '@/lib/supabase';

// Payroll (design website-3-payroll). Steps in Version 1: Attendance checked ->
// Check salaries -> Mark as paid. The bank file (WPS SIF) is left out for now.
const thisMonth = () => dubaiToday().slice(0, 8) + '01';
const aed = (f: number) => formatAed(f);
const minus = (f: number) => (f > 0 ? `− ${aed(f)}` : '0');

export default function PayrollPage() {
  const p = useProfile();
  const allowed = can(p, 'owner', 'accountant');
  const [month, setMonth] = useState(thisMonth());
  const [months, setMonths] = useState<PayrollMonth[]>([]);
  const [v, setV] = useState<PayrollView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const load = useCallback(async (m: string, recalc = true) => {
    const db = supabase();
    setError(null);
    const [list, view] = await Promise.all([
      payrollMonths(db),
      recalc ? payrollCalculate(db, m) : payrollView(db, m),
    ]);
    setMonths(list);
    setV(view);
  }, []);

  useEffect(() => {
    if (!allowed) return;
    const m = months.find((x) => x.pay_month === month);
    load(month, m?.status !== 'paid').catch((e) => setError(e.message));
  }, [allowed, month, load]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!allowed) return <p className="muted">Only the owner and the accountant can see salaries.</p>;
  if (error && !v) return <p className="error">{error}</p>;
  if (!v) return <p className="muted">Working out salaries</p>;

  const paid = v.status === 'paid';
  const fixLines = v.lines.filter((l) => l.status === 'to_fix');

  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true); setError(null); setOk(null);
    try {
      await fn();
      await load(month, true);
      if (done) setOk(done);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const markPaid = () => {
    const total = v.totals ? aed(v.totals.net_fils) : '0';
    if (!window.confirm(`Mark ${v.month_name} as paid? AED ${total} for ${v.totals?.count ?? 0} staff. `
      + `Each person gets a payslip on the phone, what was taken back goes into the amount owed, and ${v.month_name} is locked.`)) return;
    act(() => payrollMarkPaid(supabase(), month), `${v.month_name} is marked as paid. Payslips went to the staff phones.`);
  };

  const download = async () => {
    const head = ['Staff no', 'Name', 'Job', 'Basic', 'Allowances', 'Extra hours', 'Days not paid', 'Corrections', 'Repayment', 'Fines',
      'Taken back', 'Gross', 'To pay', 'WPS %', 'Status'].map((value) => ({ value, fontWeight: 'bold' as const }));
    const n = (f: number) => ({ type: Number, value: f / 100 });
    const data = v.lines.map((l) => [
      { type: Number, value: l.staff_no }, { type: String, value: l.name }, { type: String, value: l.job },
      n(l.basic_fils), n(l.allowances_fils), n(l.extra_fils), { type: Number, value: Number(l.unpaid_days) }, n(l.adjustments_fils),
      n(l.repayment_fils), n(l.fines_fils), n(l.taken_fils), n(l.gross_fils), n(l.net_fils),
      { type: Number, value: l.wps_pct == null ? 0 : Number(l.wps_pct) }, { type: String, value: lineStatus(l).text },
    ]);
    await writeXlsxFile([head, ...data] as never, { columns: head.map(() => ({ width: 13 })) })
      .toFile(`salaries-${month.slice(0, 7)}${paid ? '-paid' : ''}.xlsx`);
  };

  const step1Ok = v.attendance.unsigned === 0;
  const step1Sub = step1Ok
    ? `Signed by hotels up to ${v.attendance.check_to === dubaiToday() ? 'today' : formatDate(v.attendance.check_to).replace(/ \d{4}$/, '')}`
    : `${v.attendance.unsigned} ${v.attendance.unsigned === 1 ? 'hotel' : 'hotels'} still to sign off`;

  return (
    <>
      <div className="head">
        <div>
          <h1>{v.month_name} salaries</h1>
          <p>{dueLine(v)}</p>
        </div>
        <div className="row">
          <label className="field" style={{ minWidth: 190 }}>
            <span className="sr">Month</span>
            <select value={month} onChange={(e) => { setV(null); setMonth(e.target.value); }} aria-label="Month">
              {months.map((m) => (
                <option key={m.pay_month} value={m.pay_month}>
                  {monthName(m.pay_month)}{m.status === 'paid' ? ' (paid)' : ''}
                </option>
              ))}
            </select>
          </label>
          <button className="btn plain" onClick={download} disabled={busy || v.lines.length === 0}>Download Excel</button>
          {paid ? (
            <span className="badge good">Paid and closed</span>
          ) : v.to_fix > 0 ? (
            <button className="btn quiet" disabled>Fix {v.to_fix} {v.to_fix === 1 ? 'person' : 'people'} first</button>
          ) : (
            <button className="btn dark" onClick={markPaid} disabled={busy || !v.can_mark_paid} title={v.mark_paid_blocked_by ?? undefined}>
              Mark as paid
            </button>
          )}
        </div>
      </div>

      <ol className="steps">
        <Step n={1} done={step1Ok} on={!step1Ok} title="Attendance checked" sub={step1Sub} />
        <Step n={2} done={paid || (step1Ok && v.to_fix === 0)} on={step1Ok && v.to_fix > 0 && !paid} title="Check salaries"
          sub={v.to_fix > 0 ? `${v.to_fix} ${v.to_fix === 1 ? 'person' : 'people'} to fix` : `${v.totals?.count ?? 0} staff ready`} />
        <Step n={3} done={paid} on={!paid && v.to_fix === 0 && step1Ok} title="Mark as paid"
          sub={paid ? `Paid ${v.locked_at ? formatDate(v.locked_at.slice(0, 10)) : ''}. Payslips sent` : 'Payslips go to phones'} />
      </ol>

      {error && <p className="error">{error}</p>}
      {ok && <p className="ok">{ok}</p>}
      {!paid && !v.can_mark_paid && v.to_fix === 0 && v.mark_paid_blocked_by && <p className="muted">{v.mark_paid_blocked_by}.</p>}
      {!step1Ok && !paid && (
        <div className="card notice">
          <span>
            <b className="warn">Not signed off yet: </b>
            {v.attendance.hotels.filter((h) => !h.ok).map((h) => `${h.short_name}${h.signed_to ? ` (to ${formatDate(h.signed_to).replace(/ \d{4}$/, '')})` : ''}`).join(', ')}.
          </span>
          <Link className="btn quiet" href="/attendance">Open attendance</Link>
        </div>
      )}

      {!paid && fixLines.map((l) => <FixNotice key={l.id} line={l} busy={busy}
        onFix={(amount) => act(() => payrollSetTakeBack(supabase(), l.id, amount, 'Kept within WPS 85%'),
          `${l.name}: AED ${aed(amount)} taken back this month. The rest moves to next month.`)} />)}

      <div className="card table-card scroll">
        <table className="list">
          <thead>
            <tr>
              <th>Staff</th><th className="num">Basic</th><th className="num">Allowances</th><th className="num">Extra hours</th>
              <th className="num">Taken back</th><th className="num">To pay (AED)</th><th>Status</th>
            </tr>
          </thead>
          <tbody>
            {v.lines.map((l) => (
              <tr key={l.id}>
                <td>
                  <Link href={`/staff/${l.employee_id}`}>{l.name}</Link>
                  {(Number(l.unpaid_days) > 0 || l.carry_fils > 0 || l.adjustments_fils !== 0) && (
                    <div className="muted small">
                      {[Number(l.unpaid_days) > 0 ? `${Number(l.unpaid_days)} ${Number(l.unpaid_days) === 1 ? 'day' : 'days'} not paid` : '',
                        l.adjustments_fils ? `correction ${l.adjustments_fils > 0 ? '+' : '−'} ${aed(Math.abs(l.adjustments_fils))}` : '',
                        l.carry_fils > 0 ? `${aed(l.carry_fils)} moves to next month` : ''].filter(Boolean).join(' · ')}
                    </div>
                  )}
                </td>
                <td className="num">{aed(l.basic_fils)}</td>
                <td className="num">{aed(l.allowances_fils)}</td>
                <td className="num">{aed(l.extra_fils)}</td>
                <td className={`num${l.taken_fils > 0 ? ' warn' : ''}`}>{minus(l.taken_fils)}</td>
                <td className="num"><b>{aed(l.net_fils)}</b></td>
                <td><span className={`badge ${lineStatus(l).tone === 'bad' ? 'bad' : ''}`}>{paid ? 'Paid' : lineStatus(l).text}</span></td>
              </tr>
            ))}
            {v.lines.length === 0 && <tr><td colSpan={7} className="muted">No staff employed in {v.month_name}.</td></tr>}
            {v.totals && v.lines.length > 0 && (
              <tr className="total">
                <td><b>All {v.totals.count} staff</b></td>
                <td className="num"><b>{aed(v.totals.basic_fils)}</b></td>
                <td className="num"><b>{aed(v.totals.allowances_fils)}</b></td>
                <td className="num"><b>{aed(v.totals.extra_fils)}</b></td>
                <td className="num"><b>{minus(v.totals.taken_fils)}</b></td>
                <td className="num"><b>{aed(v.totals.net_fils)}</b></td>
                <td><b>{paid ? 'Paid' : v.to_fix > 0 ? `${v.to_fix} to fix` : 'All ready'}</b></td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {!paid && v.calculated_at && (
        <p className="muted small">
          Worked out from attendance, leave, advances and fines at {new Date(v.calculated_at).toLocaleTimeString('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit' })}.{' '}
          <button className="linklike" disabled={busy} onClick={() => act(() => Promise.resolve(), 'Worked out again.')}>Work out again</button>
        </p>
      )}
    </>
  );
}

function Step({ n, done, on, title, sub }: { n: number; done: boolean; on: boolean; title: string; sub: string }) {
  return (
    <li className={`step${done ? ' done' : ''}${on ? ' on' : ''}`}>
      <span className="dot" aria-hidden>{done ? '✓' : n}</span>
      <span><b>{title}</b><small>{sub}</small></span>
    </li>
  );
}

function FixNotice({ line, busy, onFix }: { line: PayrollLine; busy: boolean; onFix: (amount: number) => void }) {
  return (
    <>
      {line.issues.map((i, k) => {
        const t = issueText(i, line.name);
        return (
          <div className="card notice" key={k}>
            <span><b className="warn">{t.strong}</b>{t.text}</span>
            {t.fix ? (
              <button className="btn dark" disabled={busy} onClick={() => onFix(t.fix!.amount_fils)}>{t.fix.label}</button>
            ) : (
              <Link className="btn quiet" href={i.kind === 'open_attendance' ? '/attendance' : `/staff/${line.employee_id}`}>
                {i.kind === 'open_attendance' ? 'Open attendance' : 'Open staff record'}
              </Link>
            )}
          </div>
        );
      })}
    </>
  );
}
