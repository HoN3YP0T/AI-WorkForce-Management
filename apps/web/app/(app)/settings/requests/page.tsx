'use client';
import { useCallback, useEffect, useState } from 'react';
import {
  REQUEST_KIND_LABELS, listApprovalLimits, listLeaveTypes, saveLeaveType, setApprovalLimit,
  type ApprovalLimit, type LeaveType, type RequestKind,
} from '@workforce/api';
import { aedToFils, formatAed } from '@workforce/validation';
import { useProfile } from '@/components/session';
import { SettingsTabs } from '@/components/settings-tabs';
import { supabase } from '@/lib/supabase';

const ROLES: { role: ApprovalLimit['role']; label: string }[] = [
  { role: 'hr', label: 'HR' }, { role: 'operations', label: 'Operations' }, { role: 'accountant', label: 'Accountant' },
];
const KINDS: RequestKind[] = ['leave', 'swap', 'advance', 'attendance'];

/** Who approves which requests (the owner approves all), and the leave types. */
export default function RequestSettingsPage() {
  const me = useProfile();
  const [limits, setLimits] = useState<ApprovalLimit[]>([]);
  const [types, setTypes] = useState<LeaveType[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const load = useCallback(async () => {
    const db = supabase();
    const [l, t] = await Promise.all([listApprovalLimits(db), listLeaveTypes(db)]);
    setLimits(l);
    setTypes(t);
  }, []);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);
  if (me.role !== 'owner') return <p className="muted">Only the owner can change these settings.</p>;

  const run = async (fn: () => Promise<void>, msg: string) => {
    setError(null);
    setOk(null);
    try { await fn(); setOk(msg); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const find = (role: string, kind: string) => limits.find((l) => l.role === role && l.request_kind === kind);

  return (
    <>
      <div className="head"><div><h1>Settings</h1><p>Approvals and leave types. Every change is kept in the change history.</p></div></div>
      <SettingsTabs />
      {error && <p className="error">{error}</p>}
      {ok && <p className="ok">{ok}</p>}
      <section className="card table-card scroll">
        <h2 style={{ padding: '16px 30px 0' }}>Who approves requests</h2>
        <p className="muted" style={{ padding: '0 30px' }}>The owner approves everything. Tick a role to let it approve that kind of request too. For advances you can set the most it may approve.</p>
        <table className="list">
          <thead><tr><th>Request</th>{ROLES.map((r) => <th key={r.role}>{r.label}</th>)}</tr></thead>
          <tbody>
            {KINDS.map((k) => (
              <tr key={k}>
                <td><b>{REQUEST_KIND_LABELS[k]}</b></td>
                {ROLES.map((r) => {
                  const l = find(r.role, k);
                  return (
                    <td key={r.role}>
                      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <input type="checkbox" checked={!!l} style={{ width: 22, height: 22 }}
                          onChange={(e) => run(() => setApprovalLimit(supabase(), r.role, k, e.target.checked, l?.max_amount_fils ?? null), 'Saved')} />
                        {l ? 'Can approve' : 'No'}
                      </label>
                      {l && k === 'advance' && (
                        <form className="row" style={{ marginTop: 8 }} onSubmit={(e) => {
                          e.preventDefault();
                          const v = String(new FormData(e.currentTarget).get('max') ?? '').trim();
                          let max: number | null = null;
                          try { max = v ? aedToFils(v) : null; } catch { setError('Enter an amount in AED'); return; }
                          run(() => setApprovalLimit(supabase(), r.role, k, true, max), 'Saved');
                        }}>
                          <input name="max" defaultValue={l.max_amount_fils ? formatAed(l.max_amount_fils) : ''} placeholder="No limit" aria-label="Most it may approve (AED)" style={{ width: 110, minHeight: 44, borderRadius: 12, border: '1.5px solid var(--line)', padding: '0 10px' }} />
                          <button className="btn quiet" style={{ minHeight: 44 }}>Save</button>
                        </form>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card table-card scroll" style={{ marginTop: 20 }}>
        <h2 style={{ padding: '16px 30px 0' }}>Leave types</h2>
        <p className="muted" style={{ padding: '0 30px' }}>Annual leave comes from the earned balance (2.5 days a month after the first year). The other types have a yearly limit, or none.</p>
        <table className="list">
          <thead><tr><th>Type</th><th>Paid</th><th>Needs a photo</th><th>Days a year</th><th>In use</th></tr></thead>
          <tbody>
            {types.map((t) => (
              <tr key={t.code}>
                <td><b>{t.name}</b>{t.uses_balance ? ' (from the balance)' : ''}</td>
                <td><input type="checkbox" checked={t.paid} aria-label={`${t.name} paid`} style={{ width: 22, height: 22 }} onChange={(e) => run(() => saveLeaveType(supabase(), t.code, { paid: e.target.checked }), 'Saved')} /></td>
                <td><input type="checkbox" checked={t.needs_attachment} aria-label={`${t.name} needs a photo`} style={{ width: 22, height: 22 }} onChange={(e) => run(() => saveLeaveType(supabase(), t.code, { needs_attachment: e.target.checked }), 'Saved')} /></td>
                <td>
                  {t.uses_balance ? '—' : (
                    <form className="row" onSubmit={(e) => {
                      e.preventDefault();
                      const v = String(new FormData(e.currentTarget).get('days') ?? '').trim();
                      const n = v ? Number(v) : null;
                      if (n !== null && (!Number.isInteger(n) || n < 1 || n > 365)) { setError('Enter whole days from 1 to 365, or leave empty for no limit'); return; }
                      run(() => saveLeaveType(supabase(), t.code, { yearly_days: n }), 'Saved');
                    }}>
                      <input name="days" defaultValue={t.yearly_days ?? ''} placeholder="No limit" aria-label={`${t.name} days a year`} style={{ width: 90, minHeight: 44, borderRadius: 12, border: '1.5px solid var(--line)', padding: '0 10px' }} />
                      <button className="btn quiet" style={{ minHeight: 44 }}>Save</button>
                    </form>
                  )}
                </td>
                <td><input type="checkbox" checked={t.active} aria-label={`${t.name} in use`} style={{ width: 22, height: 22 }} onChange={(e) => run(() => saveLeaveType(supabase(), t.code, { active: e.target.checked }), 'Saved')} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
