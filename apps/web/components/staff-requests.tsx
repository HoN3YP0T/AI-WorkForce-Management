'use client';
// Phase 3 parts of the staff record: leave, the amount owed and fines.
import { useCallback, useEffect, useState } from 'react';
import {
  STATUS_LABELS, adjustLeave, cancelLeave, correctLedger, employeeLeaveLedger, employeeLeaveRequests, issueFine, listFines,
  listLeaveTypes, monthName, owedLine, owedSummary, recordRepayment, staffBalances,
  type Fine, type LeaveRequestRow, type LeaveType, type OwedSummary, type StaffBalances,
} from '@workforce/api';
import { aedToFils, dubaiToday, formatAed } from '@workforce/validation';
import { can, useProfile } from '@/components/session';
import { FormButtons, useSubmit } from '@/components/forms';
import { DateText, Field, FormMessage, Select } from '@/components/ui';
import { supabase } from '@/lib/supabase';

const SOURCE: Record<string, string> = { opening: 'Opening balance', earned: 'Earned', taken: 'Taken', given_back: 'Given back', adjustment: 'Adjustment' };
const KIND: Record<string, string> = { advance: 'Advance', repayment: 'Paid back', fine: 'Fine', correction: 'Correction' };

function days(n: number) {
  const s = Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, '');
  return `${s} ${Math.abs(n) === 1 ? 'day' : 'days'}`;
}

export function StaffRequestSections({ employeeId }: { employeeId: string }) {
  const p = useProfile();
  const money = can(p, 'owner', 'accountant');
  const hrLike = can(p, 'owner', 'hr');
  const [bal, setBal] = useState<StaffBalances | null>(null);
  const [types, setTypes] = useState<LeaveType[]>([]);
  const [leave, setLeave] = useState<LeaveRequestRow[]>([]);
  const [ledger, setLedger] = useState<Awaited<ReturnType<typeof employeeLeaveLedger>>>([]);
  const [owed, setOwed] = useState<OwedSummary | null>(null);
  const [fines, setFines] = useState<Fine[]>([]);
  const [open, setOpen] = useState<null | 'leave' | 'fine' | 'repay' | 'correct' | string>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const db = supabase();
    const [b, t, l] = await Promise.all([staffBalances(db, employeeId), listLeaveTypes(db), employeeLeaveRequests(db, employeeId)]);
    setBal(b);
    setTypes(t);
    setLeave(l);
    if (can(p, 'owner', 'hr', 'accountant')) setLedger(await employeeLeaveLedger(db, employeeId));
    if (money) setOwed(await owedSummary(db, employeeId));
    if (can(p, 'owner', 'hr', 'accountant')) setFines(await listFines(db, employeeId));
  }, [employeeId, money, p]);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);
  const done = async () => { setOpen(null); await load(); };
  const typeName = (code: string) => types.find((t) => t.code === code)?.name ?? code;
  const today = dubaiToday();

  return (
    <>
      {error && <p className="error">{error}</p>}
      <section className="card" style={{ marginTop: 20 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2>Leave</h2>
          {hrLike && <button className="btn quiet" onClick={() => setOpen('leave')}>Add or take away days</button>}
        </div>
        <p>
          <b>{bal ? days(bal.annual_leave_left) : '…'}</b> of annual leave left
          {bal?.sick_days_this_year ? <>, {days(bal.sick_days_this_year)} sick leave this year</> : null}
          {bal?.on_leave_today && <> · <span className="warn">On leave today</span></>}
        </p>
        {open === 'leave' && <LeaveAdjustForm employeeId={employeeId} types={types} onDone={done} onCancel={() => setOpen(null)} />}
        {leave.length > 0 && (
          <div className="scroll">
            <table className="list">
              <thead><tr><th>Leave</th><th>Days</th><th className="num">Number</th><th>Status</th><th /></tr></thead>
              <tbody>
                {leave.map((r) => (
                  <tr key={r.id}>
                    <td>{typeName(r.leave_type)}</td>
                    <td><DateText value={r.start_date} />{r.end_date !== r.start_date && <> to <DateText value={r.end_date} /></>}</td>
                    <td className="num">{r.days}</td>
                    <td>{STATUS_LABELS[r.status]}{r.decision_note ? `: ${r.decision_note}` : ''}</td>
                    <td>
                      {hrLike && r.status === 'approved' && r.start_date > today && (open === `cancel-${r.id}`
                        ? <CancelLeaveForm id={r.id} onDone={done} onCancel={() => setOpen(null)} />
                        : <button className="btn quiet" onClick={() => setOpen(`cancel-${r.id}`)}>Cancel leave</button>)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {ledger.length > 0 && (
          <details style={{ marginTop: 12 }}>
            <summary>Leave history ({ledger.length})</summary>
            <table className="list">
              <tbody>
                {ledger.map((l) => (
                  <tr key={l.id}>
                    <td><DateText value={l.on_date} /></td><td>{typeName(l.leave_type)}</td><td>{SOURCE[l.source] ?? l.source}{l.note ? `: ${l.note}` : ''}</td>
                    <td className="num">{l.days > 0 ? '+' : '−'} {days(Math.abs(l.days))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
      </section>

      {money && owed && (
        <section className="card" style={{ marginTop: 20 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2>Amount owed: AED {formatAed(Math.max(0, owed.owed_fils))}</h2>
            <div className="row">
              <button className="btn quiet" onClick={() => setOpen('repay')}>Record a repayment</button>
              <button className="btn quiet" onClick={() => setOpen('correct')}>Correct</button>
            </div>
          </div>
          <p className="muted">{owedLine(owed).replace('You owe nothing.', 'Owes nothing.')} Worked out from the history below; nobody can type over it.</p>
          {open === 'repay' && <RepayForm employeeId={employeeId} onDone={done} onCancel={() => setOpen(null)} />}
          {open === 'correct' && <CorrectForm employeeId={employeeId} onDone={done} onCancel={() => setOpen(null)} />}
          {owed.schedule.length > 0 && (
            <p>Taken from salaries: {owed.schedule.map((s) => `${monthName(s.pay_month).split(' ')[0]} ${formatAed(s.amount_fils)}`).join(', ')}</p>
          )}
          {owed.entries.length > 0 && (
            <table className="list">
              <thead><tr><th>Date</th><th>What</th><th className="num">AED</th></tr></thead>
              <tbody>
                {owed.entries.map((x, i) => (
                  <tr key={i}>
                    <td><DateText value={x.occurred_on} /></td>
                    <td>{KIND[x.kind]}{x.note ? `: ${x.note}` : ''}</td>
                    <td className="num">{x.amount_fils < 0 ? '−' : '+'} {formatAed(Math.abs(x.amount_fils))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      {can(p, 'owner', 'hr', 'accountant') && (
        <section className="card" style={{ marginTop: 20 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2>Fines</h2>
            {hrLike && <button className="btn quiet" onClick={() => setOpen('fine')}>Give a fine</button>}
          </div>
          <p className="muted">At most 5 days&apos; wages in a month, with a written record. This limit cannot be overridden.</p>
          {open === 'fine' && <FineForm employeeId={employeeId} onDone={done} onCancel={() => setOpen(null)} />}
          {fines.length ? (
            <ul>{fines.map((f) => <li key={f.id}><DateText value={f.on_date} />: AED {formatAed(f.amount_fils)}, {f.reason}</li>)}</ul>
          ) : <p className="muted">No fines.</p>}
        </section>
      )}
    </>
  );
}

type FormProps = { employeeId: string; onDone: () => void; onCancel: () => void };

function LeaveAdjustForm({ employeeId, types, onDone, onCancel }: FormProps & { types: LeaveType[] }) {
  const { error, busy, submit } = useSubmit(async (f) => {
    const n = Number(f.days);
    if (!Number.isFinite(n) || n === 0) return 'Enter the days, for example 5 or -2';
    if ((f.reason ?? '').trim().length < 5) return 'Write the reason';
    await adjustLeave(supabase(), employeeId, f.type ?? 'annual', n, f.reason!.trim());
  }, onDone);
  return (
    <form onSubmit={submit} style={{ margin: '16px 0' }}>
      <div className="form">
        <Select label="Leave" name="type" options={types.filter((t) => t.uses_balance).map((t) => ({ value: t.code, label: t.name }))} />
        <Field label="Days (minus to take away)" name="days" inputMode="decimal" required />
        <Field label="Reason" name="reason" required placeholder="Opening balance, a mistake ..." />
      </div>
      <FormMessage error={error} />
      <FormButtons busy={busy} onCancel={onCancel} label="Save" />
    </form>
  );
}

function CancelLeaveForm({ id, onDone, onCancel }: { id: string; onDone: () => void; onCancel: () => void }) {
  const { error, busy, submit } = useSubmit(async (f) => {
    if ((f.reason ?? '').trim().length < 5) return 'Write the reason';
    await cancelLeave(supabase(), id, f.reason!.trim());
  }, onDone);
  return (
    <form onSubmit={submit}>
      <Field label="Reason (the staff member sees it)" name="reason" required />
      <FormMessage error={error} />
      <FormButtons busy={busy} onCancel={onCancel} label="Cancel the leave" />
    </form>
  );
}

function FineForm({ employeeId, onDone, onCancel }: FormProps) {
  const { error, busy, submit } = useSubmit(async (f) => {
    let fils: number;
    try { fils = aedToFils(f.amount ?? ''); } catch { return 'Enter the amount in AED, for example 50'; }
    if ((f.reason ?? '').trim().length < 10) return 'Write what happened (the written record of the fine)';
    await issueFine(supabase(), employeeId, f.on_date || dubaiToday(), fils, f.reason!.trim());
  }, onDone);
  return (
    <form onSubmit={submit} style={{ margin: '16px 0' }}>
      <div className="form">
        <Field label="Date" name="on_date" type="date" defaultValue={dubaiToday()} max={dubaiToday()} required />
        <Field label="Amount (AED)" name="amount" inputMode="decimal" required />
        <Field label="What happened" name="reason" required />
      </div>
      <FormMessage error={error} />
      <FormButtons busy={busy} onCancel={onCancel} label="Give fine" />
    </form>
  );
}

function RepayForm({ employeeId, onDone, onCancel }: FormProps) {
  const { error, busy, submit } = useSubmit(async (f) => {
    let fils: number;
    try { fils = aedToFils(f.amount ?? ''); } catch { return 'Enter the amount in AED'; }
    if ((f.note ?? '').trim().length < 5) return 'Write how it was paid';
    await recordRepayment(supabase(), employeeId, fils, f.on_date || dubaiToday(), f.note!.trim());
  }, onDone);
  return (
    <form onSubmit={submit} style={{ margin: '16px 0' }}>
      <p className="muted">Only for money paid back outside payroll, for example in cash. Payroll records its own repayments.</p>
      <div className="form">
        <Field label="Date" name="on_date" type="date" defaultValue={dubaiToday()} required />
        <Field label="Amount (AED)" name="amount" inputMode="decimal" required />
        <Field label="How it was paid" name="note" required />
      </div>
      <FormMessage error={error} />
      <FormButtons busy={busy} onCancel={onCancel} label="Save repayment" />
    </form>
  );
}

function CorrectForm({ employeeId, onDone, onCancel }: FormProps) {
  const { error, busy, submit } = useSubmit(async (f) => {
    let fils: number;
    try { fils = aedToFils(f.amount ?? ''); } catch { return 'Enter the amount in AED, with a minus to take off'; }
    if ((f.reason ?? '').trim().length < 10) return 'Write the reason for the correction';
    await correctLedger(supabase(), employeeId, fils, f.reason!.trim());
  }, onDone);
  return (
    <form onSubmit={submit} style={{ margin: '16px 0' }}>
      <p className="muted">A correction is a new line. The old lines stay, so the history shows what changed and why.</p>
      <div className="form">
        <Field label="Amount (AED, minus to take off)" name="amount" inputMode="decimal" required />
        <Field label="Reason" name="reason" required />
      </div>
      <FormMessage error={error} />
      <FormButtons busy={busy} onCancel={onCancel} label="Save correction" />
    </form>
  );
}
