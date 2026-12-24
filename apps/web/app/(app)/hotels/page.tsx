'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { listHotels, listShifts, saveHotel, saveShift, type Hotel, type ShiftTemplate } from '@workforce/api';
import { SHIFT_KINDS, SHIFT_LABELS, hotelInputSchema, shiftInputSchema } from '@workforce/validation';
import { can, useProfile } from '@/components/session';
import { Field, FormMessage, Select, firstIssue, formObject } from '@/components/ui';
import { supabase } from '@/lib/supabase';

export default function HotelsPage() {
  const p = useProfile();
  const router = useRouter();
  const edit = can(p, 'owner', 'operations');
  const [hotels, setHotels] = useState<Hotel[] | null>(null);
  const [shifts, setShifts] = useState<ShiftTemplate[]>([]);
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState<{ error?: string; ok?: string }>({});

  const load = useCallback(async () => {
    const db = supabase();
    const [h, s] = await Promise.all([listHotels(db), listShifts(db)]);
    setHotels(h);
    setShifts(s);
  }, []);
  useEffect(() => { load().catch((e) => setMsg({ error: e.message })); }, [load]);

  return (
    <>
      <div className="head">
        <div><h1>Hotels</h1><p>Clock-in place and distance, contact person and the posts needed for each shift.</p></div>
        {edit && <button className="btn primary" onClick={() => setAdding(!adding)}>{adding ? 'Close' : 'Add hotel'}</button>}
      </div>

      {adding && (
        <form className="card" style={{ marginBottom: 20 }} onSubmit={async (e) => {
          e.preventDefault();
          const parsed = hotelInputSchema.safeParse(formObject(e.currentTarget));
          if (!parsed.success) return setMsg({ error: firstIssue(parsed.error) });
          try {
            const id = await saveHotel(supabase(), parsed.data);
            router.push(`/hotels/${id}`);
          } catch (x) { setMsg({ error: (x as Error).message }); }
        }}>
          <h2 style={{ marginBottom: 16 }}>New hotel</h2>
          <div className="form">
            <Field label="Name" name="name" required />
            <Field label="Short name (roster and phone)" name="short_name" required placeholder="Azure Bay" />
            <Field label="Address" name="address" />
            <Field label="Latitude" name="lat" required placeholder="25.0790" inputMode="decimal" />
            <Field label="Longitude" name="lng" required placeholder="55.1395" inputMode="decimal" />
            <Field label="Clock-in distance (metres)" name="clock_radius_m" defaultValue="200" type="number" />
            <Field label="Contact person" name="contact_name" />
            <Field label="Contact phone" name="contact_phone" />
          </div>
          <p className="muted">Tip: in Google Maps, press and hold on the hotel entrance to copy its latitude and longitude.</p>
          <FormMessage error={msg.error} />
          <button className="btn dark" type="submit">Save hotel</button>
        </form>
      )}

      <div className="card table-card scroll">
        <table className="list">
          <thead><tr><th>Hotel</th><th>Address</th><th className="num">Clock-in distance</th><th>Contact</th><th>Status</th></tr></thead>
          <tbody>
            {hotels?.map((h) => (
              <tr key={h.id}>
                <td><Link href={`/hotels/${h.id}`}>{h.name}</Link></td>
                <td className="muted">{h.address ?? '—'}</td>
                <td className="num">{h.clock_radius_m} m</td>
                <td>{h.contact_name ?? '—'}{h.contact_phone ? <span className="muted">, {h.contact_phone}</span> : null}</td>
                <td>{h.active ? <span className="badge good">Active</span> : <span className="badge">Not active</span>}</td>
              </tr>
            ))}
            {hotels?.length === 0 && <tr><td colSpan={5} className="muted">No hotels yet.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="card" style={{ marginTop: 20 }}>
        <h2 style={{ marginBottom: 12 }}>Shifts</h2>
        <p className="muted" style={{ marginTop: 0 }}>Used for posts and on the roster. A shift that ends before it starts ends the next day; it belongs to the day it starts.</p>
        <table className="list">
          <thead><tr><th>Name</th><th>Colour</th><th>Times</th><th className="num">Break</th></tr></thead>
          <tbody>
            {shifts.map((s) => (
              <tr key={s.id}><td>{s.name}</td><td>{SHIFT_LABELS[s.kind]}</td><td>{s.start_time.slice(0, 5)} to {s.end_time.slice(0, 5)}</td><td className="num">{s.break_minutes} min</td></tr>
            ))}
          </tbody>
        </table>
        {edit && (
          <form style={{ marginTop: 16 }} onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const parsed = shiftInputSchema.safeParse(formObject(form));
            if (!parsed.success) return setMsg({ error: firstIssue(parsed.error) });
            try { await saveShift(supabase(), parsed.data); form.reset(); setMsg({ ok: 'Shift added.' }); await load(); }
            catch (x) { setMsg({ error: (x as Error).message }); }
          }}>
            <div className="form">
              <Field label="New shift name" name="name" required placeholder="Split" />
              <Select label="Colour" name="kind" options={SHIFT_KINDS.map((k) => ({ value: k, label: SHIFT_LABELS[k] }))} />
              <Field label="Starts" name="start_time" type="time" required />
              <Field label="Ends" name="end_time" type="time" required />
              <Field label="Break (minutes)" name="break_minutes" type="number" defaultValue="60" />
            </div>
            <FormMessage error={adding ? null : msg.error} ok={msg.ok} />
            <button className="btn quiet" type="submit" style={{ marginTop: 8 }}>Add shift</button>
          </form>
        )}
      </div>
    </>
  );
}
