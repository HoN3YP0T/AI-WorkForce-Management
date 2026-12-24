'use client';
import { useCallback, useEffect, useState } from 'react';
import { addHoliday, addRamadan, deleteHoliday, deleteRamadan, listHolidays, listRamadan, type Holiday, type RamadanPeriod } from '@workforce/api';
import { formatDate } from '@workforce/validation';
import { useProfile } from '@/components/session';
import { SettingsTabs } from '@/components/settings-tabs';
import { supabase } from '@/lib/supabase';

// Public holidays (work on them is paid normal pay + 50%) and Ramadan dates
// (a shorter working day, so overtime starts earlier). Paid months are locked.
export default function CalendarSettingsPage() {
  const me = useProfile();
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [ramadan, setRamadan] = useState<RamadanPeriod[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const load = useCallback(async () => {
    const db = supabase();
    const [h, r] = await Promise.all([listHolidays(db), listRamadan(db)]);
    setHolidays(h); setRamadan(r);
  }, []);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);
  if (!['owner', 'hr'].includes(me.role)) return <p className="muted">Only the owner and HR can change these settings.</p>;

  const run = async (fn: () => Promise<void>, msg: string, form?: HTMLFormElement) => {
    setError(null); setOk(null);
    try { await fn(); setOk(msg); form?.reset(); await load(); } catch (e) { setError((e as Error).message); }
  };

  return (
    <>
      <div className="head">
        <div>
          <h1>Settings</h1>
          <p>Public holidays and Ramadan dates. Check them each year, as some dates follow the moon.</p>
        </div>
      </div>
      <SettingsTabs />
      {error && <p className="error">{error}</p>}
      {ok && <p className="ok">{ok}</p>}

      <div className="card">
        <h2>Public holidays</h2>
        <form className="form" onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          run(() => addHoliday(supabase(), String(f.get('on')), String(f.get('name'))), 'Holiday added.', e.currentTarget);
        }}>
          <label className="field">Date<input type="date" name="on" required /></label>
          <label className="field">Name<input name="name" required minLength={2} placeholder="National Day" /></label>
          <div className="row" style={{ alignSelf: 'end' }}><button className="btn dark">Add holiday</button></div>
        </form>
        <table className="list" style={{ marginTop: 16 }}>
          <tbody>
            {holidays.map((h) => (
              <tr key={h.id}>
                <td>{formatDate(h.on_date)}</td><td>{h.name}</td>
                <td className="num"><button className="linklike" onClick={() => run(() => deleteHoliday(supabase(), h.id), 'Holiday removed.')}>Remove</button></td>
              </tr>
            ))}
            {holidays.length === 0 && <tr><td className="muted">No holidays yet.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="card" style={{ marginTop: 24 }}>
        <h2>Ramadan</h2>
        <form className="form" onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          run(() => addRamadan(supabase(), String(f.get('from')), String(f.get('to')), Number(f.get('hours'))), 'Ramadan dates added.', e.currentTarget);
        }}>
          <label className="field">First day<input type="date" name="from" required /></label>
          <label className="field">Last day<input type="date" name="to" required /></label>
          <label className="field">Working hours a day<input type="number" name="hours" min={1} max={12} step={0.5} defaultValue={6} required /></label>
          <div className="row" style={{ alignSelf: 'end' }}><button className="btn dark">Add Ramadan dates</button></div>
        </form>
        <table className="list" style={{ marginTop: 16 }}>
          <tbody>
            {ramadan.map((r) => (
              <tr key={r.id}>
                <td>{formatDate(r.starts_on)} to {formatDate(r.ends_on)}</td><td>{r.daily_hours} hours a day</td>
                <td className="num"><button className="linklike" onClick={() => run(() => deleteRamadan(supabase(), r.id), 'Ramadan dates removed.')}>Remove</button></td>
              </tr>
            ))}
            {ramadan.length === 0 && <tr><td className="muted">No Ramadan dates yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
