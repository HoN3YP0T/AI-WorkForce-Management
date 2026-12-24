'use client';
// Phase 4 part of the staff record: this month's pay so far, payslips, and
// corrections to a paid month (they go into the next open month).
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  addPayrollAdjustment, carryText, listPayrollAdjustments, monthName, payLines, payslipsFor, staffPay,
  type PayCard, type PayslipRow,
} from '@workforce/api';
import { aedToFils, formatAed } from '@workforce/validation';
import { FormButtons, useSubmit } from '@/components/forms';
import { Field, FormMessage, Select } from '@/components/ui';
import { supabase } from '@/lib/supabase';

export function StaffPaySection({ employeeId }: { employeeId: string }) {
  const [card, setCard] = useState<PayCard | null>(null);
  const [slips, setSlips] = useState<PayslipRow[]>([]);
  const [adjs, setAdjs] = useState<Awaited<ReturnType<typeof listPayrollAdjustments>>>([]);
  const [open, setOpen] = useState(false);
  const [ok, setOk] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const db = supabase();
    const [c, s, a] = await Promise.all([staffPay(db, employeeId), payslipsFor(db, employeeId), listPayrollAdjustments(db, employeeId)]);
    setCard(c); setSlips(s); setAdjs(a);
  }, [employeeId]);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);

  const form = useSubmit(async (f) => {
    const sign = f.direction === 'take' ? -1 : 1;
    const r = await addPayrollAdjustment(supabase(), employeeId, f.month!, sign * aedToFils(f.amount!), f.reason!);
    setOk(`Correction added. It is paid in the ${r.month_name} salary.`);
  }, () => { setOpen(false); load(); });

  return (
    <section className="card" style={{ marginTop: 20 }}>
      <h2>Pay this month</h2>
      {error && <p className="error">{error}</p>}
      {card && (
        <>
          <p className="muted">{card.month_name}{card.so_far ? ' so far' : ''}{card.paid ? ', paid' : ''}</p>
          <table className="list">
            <tbody>
              {payLines(card).map((l, k) => (
                <tr key={k}>
                  <td>{l.label}{l.note && <div className="muted small">{l.note}</div>}</td>
                  <td className={`num${l.sign === '-' ? ' warn' : ''}`}>{l.sign === '-' ? '− ' : l.sign === '+' ? '+ ' : ''}{formatAed(l.fils)}</td>
                </tr>
              ))}
              <tr className="total"><td><b>{card.paid ? 'Paid' : 'To pay'}</b></td><td className="num"><b>AED {formatAed(card.result.net_fils)}</b></td></tr>
            </tbody>
          </table>
          {carryText(card) && <p className="muted">{carryText(card)}</p>}
        </>
      )}

      <h3 style={{ marginTop: 24 }}>Payslips</h3>
      {slips.length ? (
        <ul>{slips.map((s) => <li key={s.id}><Link href={`/payslips/${s.id}`}>{s.month_name}</Link>: AED {formatAed(s.net_fils)}{s.seen_at ? '' : ' (not opened yet)'}</li>)}</ul>
      ) : <p className="muted">No payslips yet.</p>}

      <h3 style={{ marginTop: 24 }}>Corrections to paid months</h3>
      <FormMessage ok={ok} />
      {adjs.length > 0 && (
        <ul>{adjs.map((a) => (
          <li key={a.id}>{monthName(a.for_month)}: {a.amount_fils > 0 ? '+' : '−'} AED {formatAed(Math.abs(a.amount_fils))}, paid in {monthName(a.apply_in_month)}. {a.reason}</li>
        ))}</ul>
      )}
      {open ? (
        <form className="form" onSubmit={form.submit}>
          <Select label="Paid month" name="month" required options={slips.map((s) => ({ value: s.pay_month, label: s.month_name }))} />
          <Select label="Change" name="direction" options={[{ value: 'add', label: 'Pay more' }, { value: 'take', label: 'Take back' }]} />
          <Field label="Amount (AED)" name="amount" inputMode="decimal" required />
          <Field label="Reason" name="reason" required minLength={5} placeholder="Overtime on 28 November was missed" />
          <FormMessage error={form.error} />
          <FormButtons busy={form.busy} onCancel={() => setOpen(false)} label="Add correction" />
        </form>
      ) : slips.length > 0 ? (
        <button className="btn quiet" onClick={() => { setOk(null); setOpen(true); }}>Correct a paid month</button>
      ) : <p className="muted">Corrections can be added once a month is paid.</p>}
    </section>
  );
}
