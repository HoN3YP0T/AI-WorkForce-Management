'use client';
import { useCallback, useEffect, useState } from 'react';
import { listHotelRates, listHotels, listJobRoles, rateOn, removeHotelRate, saveHotelRates, type Hotel, type HotelRate, type JobRole, type RateUnit } from '@workforce/api';
import { aedToFils, dubaiToday, formatAed, formatDate } from '@workforce/validation';
import { ask } from '@/components/ask';
import { InvoiceTabs } from '@/components/invoice-tabs';
import { FormMessage } from '@/components/ui';
import { thisMonth } from '@/lib/months';
import { supabase } from '@/lib/supabase';

type Row = { unit: RateUnit; rate: string; ot: string };
const text = (fils: number) => formatAed(fils).replace(/,/g, '');

/** What hotels pay for each job. One normal rate for every hotel, and an own rate only where a hotel pays something else. */
export default function RatesPage() {
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [jobs, setJobs] = useState<JobRole[]>([]);
  const [rates, setRates] = useState<HotelRate[] | null>(null);
  const [hotel, setHotel] = useState('');
  const [from, setFrom] = useState(thisMonth());
  const [edit, setEdit] = useState<Record<string, Row>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ error?: string; ok?: string }>({});
  const today = dubaiToday();

  const load = useCallback(async () => {
    const [h, j, r] = await Promise.all([listHotels(supabase(), { activeOnly: true }), listJobRoles(supabase()), listHotelRates(supabase())]);
    setHotels(h); setJobs(j); setRates(r);
  }, []);
  useEffect(() => { load().catch((e) => setMsg({ error: e.message })); }, [load]);
  const act = async (fn: () => Promise<string>) => {
    setBusy(true); setMsg({});
    try { const ok = await fn(); setEdit({}); await load(); setMsg({ ok }); } catch (e) { setMsg({ error: e instanceof Error ? e.message : String(e) }); }
    setBusy(false);
  };

  if (!rates) return <><div className="head"><h1>Invoices</h1></div><InvoiceTabs />{msg.error ? <p className="error">{msg.error}</p> : <p className="muted">Loading</p>}</>;
  const now = (job: string): Row => {
    const r = rateOn(rates, hotel || null, job, today);
    return r ? { unit: r.unit, rate: text(r.rate_fils), ot: text(r.ot_rate_fils) } : { unit: 'hour', rate: '', ot: '' };
  };
  const set = (job: string, change: Partial<Row>) => setEdit((x) => ({ ...x, [job]: { ...(x[job] ?? now(job)), ...change } }));
  const changed = Object.keys(edit);
  const own = new Map<string, number>();
  hotels.forEach((h) => own.set(h.id, new Set(rates.filter((r) => r.hotel_id === h.id).map((r) => r.job_role_id)).size));

  const save = () => act(async () => {
    const rows = changed.map((job) => {
      const r = edit[job]!;
      const name = jobs.find((j) => j.id === job)?.name ?? '';
      let rate = 0; let ot = 0;
      try { rate = aedToFils(r.rate); ot = r.ot.trim() ? aedToFils(r.ot) : r.unit === 'hour' ? rate : 0; } catch { throw new Error(`Check the amounts for ${name}.`); }
      if (rate <= 0 || ot < 0) throw new Error(`Check the amounts for ${name}.`);
      return { hotel_id: hotel || null, job_role_id: job, valid_from: from, unit: r.unit, rate_fils: rate, ot_rate_fils: ot };
    });
    await saveHotelRates(supabase(), rows);
    return `Saved ${rows.length} ${rows.length === 1 ? 'rate' : 'rates'} from ${formatDate(from)}.`;
  });

  return (
    <>
      <div className="head"><div><h1>Rates</h1><p>What hotels pay you for each job, before VAT. Invoices use these with the hours from attendance.</p></div></div>
      <InvoiceTabs />
      <div className="card" style={{ marginBottom: 20 }}>
        <div className="form">
          <label className="field">For
            <select value={hotel} onChange={(e) => { setHotel(e.target.value); setEdit({}); setMsg({}); }}>
              <option value="">Every hotel (normal rate)</option>
              {hotels.map((h) => <option key={h.id} value={h.id}>{h.name}{own.get(h.id) ? ' (own rates)' : ''}</option>)}
            </select>
          </label>
          <label className="field">New rates start on<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        </div>
      </div>
      <FormMessage error={msg.error} ok={msg.ok} />
      <div className="card table-card scroll">
        <table className="list tight rates">
          <thead><tr><th>Job</th><th>Charge for</th><th>Rate (AED)</th><th>One overtime hour (AED)</th><th>Now</th></tr></thead>
          <tbody>
            {jobs.map((j) => {
              const v = edit[j.id] ?? now(j.id);
              const r = rateOn(rates, hotel || null, j.id, today);
              const next = rates.filter((x) => x.hotel_id === (hotel || null) && x.job_role_id === j.id && x.valid_from > today).at(-1);
              return (
                <tr key={j.id}>
                  <td><b>{j.name}</b></td>
                  <td><select aria-label={`${j.name}, charge for`} value={v.unit} onChange={(e) => set(j.id, { unit: e.target.value as RateUnit })}><option value="hour">Each hour</option><option value="day">Each day worked</option></select></td>
                  <td><input aria-label={`${j.name}, rate`} inputMode="decimal" value={v.rate} onChange={(e) => set(j.id, { rate: e.target.value })} placeholder="0" /></td>
                  <td><input aria-label={`${j.name}, overtime rate`} inputMode="decimal" value={v.ot} onChange={(e) => set(j.id, { ot: e.target.value })} placeholder={v.unit === 'hour' ? 'Same as the rate' : 'Not charged'} /></td>
                  <td className="muted">
                    {!r ? <span className="warn">No rate</span> : hotel && !r.hotel_id ? 'Normal rate' : `Since ${formatDate(r.valid_from)}`}
                    {next && `. AED ${formatAed(next.rate_fils)} from ${formatDate(next.valid_from)}`}
                    {hotel && r?.hotel_id && <> <button className="linklike" disabled={busy} onClick={async () => {
                      if (await ask(`Remove this hotel's own rate for ${j.name}? The normal rate is used again.`, 'Use the normal rate')) act(async () => { await removeHotelRate(supabase(), hotel, j.id); return `${j.name} uses the normal rate again.`; });
                    }}>Use the normal rate</button></>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="row" style={{ marginTop: 16 }}>
        <button className="btn primary" disabled={busy || changed.length === 0 || !from} onClick={save}>{busy ? 'Saving…' : changed.length ? `Save ${changed.length} ${changed.length === 1 ? 'rate' : 'rates'}` : 'Save'}</button>
        <span className="muted">Invoices you already issued do not change.</span>
      </div>
    </>
  );
}
