'use client';
import { useEffect, useState } from 'react';
import { dubaiDate, dubaiTime, formatDate } from '@workforce/validation';
import { useProfile } from '@/components/session';
import { supabase } from '@/lib/supabase';

// Change history: who changed what and when, for pay, attendance and approval
// records. Read only: nobody can edit or delete it (the database blocks it).
const GROUPS: Record<string, string[]> = {
  Pay: ['payroll_runs', 'payroll_lines', 'payroll_adjustments', 'payslips', 'pay_rules', 'employee_pay_terms', 'ledger_entries', 'repayment_schedule', 'fines', 'advance_requests'],
  Attendance: ['attendance_records', 'attendance_corrections', 'duties', 'duty_offers', 'attendance_fix_requests'],
  'By itself': ['leave_requests', 'advance_requests', 'swap_requests', 'attendance_fix_requests', 'ledger_entries', 'duty_offers'],
  Approvals: ['leave_requests', 'document_updates', 'swap_requests', 'approval_limits', 'leave_ledger', 'leave_types'],
  Settings: ['auto_settings', 'public_holidays', 'ramadan_periods', 'profiles', 'staff_invites'],
};
type Row = { id: number; table_name: string; row_id: string | null; action: string; old_row: Record<string, unknown> | null; new_row: Record<string, unknown> | null; actor: string | null; at: string; by_auto: boolean };
const ACTION: Record<string, string> = { INSERT: 'Added', UPDATE: 'Changed', DELETE: 'Removed' };

function changed(r: Row): string {
  if (r.action !== 'UPDATE' || !r.old_row || !r.new_row) return '';
  return Object.keys(r.new_row)
    .filter((k) => !['updated_at', 'detail'].includes(k) && JSON.stringify(r.old_row![k]) !== JSON.stringify(r.new_row![k]))
    .slice(0, 4).map((k) => `${k.replace(/_/g, ' ')}: ${String(r.old_row![k] ?? '—')} → ${String(r.new_row![k] ?? '—')}`).join('; ');
}

export default function HistoryPage() {
  const me = useProfile();
  const [group, setGroup] = useState('Pay');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (me.role !== 'owner') return;
    setRows(null);
    const db = supabase();
    const all = db.from('audit_log').select('*').in('table_name', GROUPS[group]!);
    (group === 'By itself' ? all.eq('by_auto', true) : all).order('at', { ascending: false }).limit(200)
      .then(async ({ data, error: e }) => {
        if (e) { setError(e.message); return; }
        const list = (data ?? []) as Row[];
        const ids = [...new Set(list.map((r) => r.actor).filter(Boolean))] as string[];
        if (ids.length) {
          const p = await db.from('profiles').select('id, full_name').in('id', ids);
          setNames(Object.fromEntries((p.data ?? []).map((x: { id: string; full_name: string }) => [x.id, x.full_name])));
        }
        setRows(list);
      });
  }, [group, me.role]);

  if (me.role !== 'owner') return <p className="muted">Only the owner can see the change history.</p>;
  return (
    <>
      <div className="head">
        <div>
          <h1>Change history</h1>
          <p>Who changed what, and when. Nobody can edit or delete it. Latest 200.</p>
        </div>
      </div>
      <div className="tabs">
        {Object.keys(GROUPS).map((g) => <button key={g} className={g === group ? 'on' : ''} onClick={() => setGroup(g)}>{g}</button>)}
      </div>
      {error && <p className="error">{error}</p>}
      {!rows ? <p className="muted">Loading</p> : (
        <div className="card table-card scroll">
          <table className="list">
            <thead><tr><th>When</th><th>Who</th><th>What</th><th>Change</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{formatDate(dubaiDate(r.at)).replace(/ \d{4}$/, '')}, {dubaiTime(r.at)}</td>
                  <td>{r.by_auto ? 'Automatic, by your rules' : r.actor ? names[r.actor] ?? 'A login' : 'System'}</td>
                  <td>{ACTION[r.action] ?? r.action} {r.table_name.replace(/_/g, ' ')}</td>
                  <td className="small">{changed(r)}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={4} className="muted">No changes yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
