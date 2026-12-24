'use client';
import { useCallback, useEffect, useState } from 'react';
import { PAY_RULE_LABELS, listPayRules, payRuleText, setPayRule, type PayRule } from '@workforce/api';
import { dubaiToday, formatDate } from '@workforce/validation';
import { useProfile } from '@/components/session';
import { SettingsTabs } from '@/components/settings-tabs';
import { supabase } from '@/lib/supabase';

// Pay and labour rules: dated settings, never hard-coded. A change
// starts on a date; the old value stays for the months before it.
const ORDER = ['salary_due', 'wps_min_pct', 'advance_repayment_max_pct', 'total_deductions_max_pct', 'fines_max_days', 'fines_basis',
  'normal_hours', 'break_rule', 'overtime_limit', 'overtime_pay', 'hourly_rate_basis', 'rest_day_work', 'public_holiday_work',
  'outdoor_ban', 'absence', 'sick_leave_pay', 'ramadan_hours', 'joining_month', 'take_back_order', 'advance_request',
  'annual_leave', 'leave_request', 'clock_in', 'help_contacts'];

export default function PayRulesPage() {
  const me = useProfile();
  const [rules, setRules] = useState<PayRule[]>([]);
  const [edit, setEdit] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const load = useCallback(async () => setRules(await listPayRules(supabase())), []);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);
  if (!['owner', 'hr'].includes(me.role)) return <p className="muted">Only the owner and HR can see settings.</p>;

  const today = dubaiToday();
  const at = (k: string) => (ORDER.includes(k) ? ORDER.indexOf(k) : 999);
  const keys = [...new Set(rules.map((r) => r.key))].sort((a, b) => at(a) - at(b));
  const current = (key: string) => rules.find((r) => r.key === key && r.valid_from <= today && (!r.valid_to || r.valid_to >= today));
  const later = (key: string) => rules.filter((r) => r.key === key && r.valid_from > today);
  const earlier = (key: string) => rules.filter((r) => r.key === key && r.valid_to && r.valid_to < today);

  const save = async (e: React.FormEvent<HTMLFormElement>, key: string) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setError(null); setOk(null);
    try {
      const value = JSON.parse(String(f.get('value')));
      await setPayRule(supabase(), key, value, String(f.get('from')), String(f.get('note') || ''));
      setOk(`${PAY_RULE_LABELS[key] ?? key}: new value from ${formatDate(String(f.get('from')))}.`);
      setEdit(null);
      await load();
    } catch (err) {
      setError(err instanceof SyntaxError ? 'The value is not valid. Keep the same names and change only the numbers.' : (err as Error).message);
    }
  };

  return (
    <>
      <div className="head">
        <div>
          <h1>Settings</h1>
          <p>Pay and labour rules. Each change starts on a date, and the months before it keep the old value.</p>
        </div>
      </div>
      <SettingsTabs />
      {error && <p className="error">{error}</p>}
      {ok && <p className="ok">{ok}</p>}
      <div className="card table-card scroll">
        <table className="list">
          <thead><tr><th>Rule</th><th>Value now</th><th>Since</th>{me.role === 'owner' && <th />}</tr></thead>
          <tbody>
            {keys.map((key) => {
              const c = current(key);
              return (
                <tr key={key}>
                  <td><b>{PAY_RULE_LABELS[key] ?? key}</b></td>
                  <td>
                    {c ? payRuleText(key, c.value) : <span className="muted">Not set today</span>}
                    {later(key).map((r) => <div key={r.id} className="muted small">From {formatDate(r.valid_from)}: {payRuleText(key, r.value)}</div>)}
                    {earlier(key).slice(0, 1).map((r) => <div key={r.id} className="muted small">Until {formatDate(r.valid_to!)}: {payRuleText(key, r.value)}</div>)}
                    {edit === key && c && (
                      <form className="form" style={{ marginTop: 12 }} onSubmit={(e) => save(e, key)}>
                        <label className="field">New value<textarea name="value" rows={3} defaultValue={JSON.stringify(c.value)} required /></label>
                        <label className="field">Starts on<input type="date" name="from" defaultValue={today} required /></label>
                        <label className="field">Why (kept in the change history)<input name="note" placeholder="Confirmed by our PRO" /></label>
                        <div className="row"><button className="btn dark">Save</button><button type="button" className="btn quiet" onClick={() => setEdit(null)}>Cancel</button></div>
                      </form>
                    )}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{c ? formatDate(c.valid_from) : '—'}</td>
                  {me.role === 'owner' && <td>{edit !== key && c && <button className="linklike" onClick={() => setEdit(key)}>Change</button>}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
