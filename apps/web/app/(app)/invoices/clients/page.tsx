'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { listHotelBilling, listHotels, saveHotelBilling, type Hotel, type HotelBilling } from '@workforce/api';
import { InvoiceTabs } from '@/components/invoice-tabs';
import { FormMessage } from '@/components/ui';
import { supabase } from '@/lib/supabase';

type Row = { legal_name: string; trn: string; address: string; city: string; email: string; po_number: string; payment_days: string };
const FIELDS: { key: keyof Row; label: string; width: number; hint?: string }[] = [
  { key: 'legal_name', label: 'Company name on the invoice', width: 230 }, { key: 'trn', label: 'VAT number (TRN)', width: 165, hint: '15 digits' },
  { key: 'address', label: 'Address', width: 230 }, { key: 'city', label: 'Emirate', width: 110 }, { key: 'email', label: 'Accounts email', width: 200 },
  { key: 'po_number', label: 'Order no', width: 110 }, { key: 'payment_days', label: 'Days to pay', width: 90, hint: 'Normal' },
];

/** Who each invoice is made out to. All hotels in one table, saved together. */
export default function ClientsPage() {
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [saved, setSaved] = useState<Map<string, HotelBilling> | null>(null);
  const [edit, setEdit] = useState<Record<string, Row>>({});
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ error?: string; ok?: string }>({});

  const load = useCallback(async () => {
    const [h, b] = await Promise.all([listHotels(supabase(), { activeOnly: true }), listHotelBilling(supabase())]);
    setHotels(h); setSaved(new Map(b.map((x) => [x.hotel_id, x])));
  }, []);
  useEffect(() => { load().catch((e) => setMsg({ error: e.message })); }, [load]);

  const value = (h: Hotel): Row => {
    const b = saved?.get(h.id);
    return edit[h.id] ?? { legal_name: b?.legal_name ?? '', trn: b?.trn ?? '', address: b?.address ?? '', city: b?.city ?? 'Dubai', email: b?.email ?? '', po_number: b?.po_number ?? '',
      payment_days: b?.payment_days == null ? '' : String(b.payment_days) };
  };
  const set = (h: Hotel, key: keyof Row, v: string) => setEdit((x) => ({ ...x, [h.id]: { ...value(h), [key]: v } }));
  const missing = useMemo(() => hotels.filter((h) => !saved?.has(h.id) && !edit[h.id]), [hotels, saved, edit]);
  const shown = hotels.filter((h) => h.name.toLowerCase().includes(search.trim().toLowerCase()));
  const changed = Object.keys(edit);

  const save = async () => {
    setBusy(true); setMsg({});
    try {
      const rows = changed.map((id): HotelBilling => {
        const r = edit[id]!;
        const name = hotels.find((h) => h.id === id)?.name ?? '';
        const trn = r.trn.replace(/\s/g, '');
        if (r.legal_name.trim().length < 2) throw new Error(`${name}: write the company name.`);
        if (r.address.trim().length < 5) throw new Error(`${name}: write the address.`);
        if (trn && !/^\d{15}$/.test(trn)) throw new Error(`${name}: a VAT number has 15 digits.`);
        if (r.payment_days.trim() && !/^\d{1,3}$/.test(r.payment_days.trim())) throw new Error(`${name}: write the days to pay as a number.`);
        return { hotel_id: id, legal_name: r.legal_name.trim(), trn: trn || null, address: r.address.trim(), city: r.city.trim() || 'Dubai', email: r.email.trim() || null,
          po_number: r.po_number.trim() || null, payment_days: r.payment_days.trim() ? Number(r.payment_days) : null };
      });
      await saveHotelBilling(supabase(), rows);
      setEdit({}); await load(); setMsg({ ok: `Saved ${rows.length} ${rows.length === 1 ? 'client' : 'clients'}.` });
    } catch (e) { setMsg({ error: e instanceof Error ? e.message : String(e) }); }
    setBusy(false);
  };

  return (
    <>
      <div className="head">
        <div><h1>Client details</h1><p>Who each hotel's invoice is made out to.</p></div>
        <button className="btn primary" disabled={busy || !changed.length} onClick={save}>{busy ? 'Saving…' : changed.length ? `Save ${changed.length} ${changed.length === 1 ? 'client' : 'clients'}` : 'Save'}</button>
      </div>
      <InvoiceTabs />
      <FormMessage error={msg.error} ok={msg.ok} />
      {!saved ? !msg.error && <p className="muted">Loading</p> : (
        <>
          {missing.length > 0 && (
            <div className="card notice">
              <span><b className="warn">{missing.length} {missing.length === 1 ? 'hotel has' : 'hotels have'} no details.</b> Start with the hotel's own name and address, then correct what is different.</span>
              <button className="btn dark" onClick={() => setEdit((x) => ({ ...x, ...Object.fromEntries(missing.map((h) => [h.id, { ...value(h), legal_name: h.name, address: h.address ?? '' }])) }))}>Fill in from the hotels</button>
            </div>
          )}
          {hotels.length > 8 && <label className="field" style={{ maxWidth: 360, marginBottom: 16 }}><span className="sr">Find a hotel</span><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a hotel" /></label>}
          <div className="card table-card scroll">
            <table className="list tight rates">
              <thead><tr><th>Hotel</th>{FIELDS.map((f) => <th key={f.key}>{f.label}</th>)}</tr></thead>
              <tbody>
                {shown.map((h) => {
                  const v = value(h);
                  return (
                    <tr key={h.id}>
                      <td style={{ minWidth: 160 }}><b>{h.name}</b>{!saved.has(h.id) && !edit[h.id] && <><br /><span className="warn small">No details</span></>}</td>
                      {FIELDS.map((f) => <td key={f.key}><input aria-label={`${h.name}, ${f.label}`} style={{ width: f.width }} placeholder={f.hint} value={v[f.key]} onChange={(e) => set(h, f.key, e.target.value)} /></td>)}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
