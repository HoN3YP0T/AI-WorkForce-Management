'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { hotelMonthCsv, hotelMonthReport, listHotels, type Hotel, type HotelMonthRow } from '@workforce/api';
import { monthParam, monthTitle, shiftMonth, thisMonth } from '@/lib/months';
import { supabase } from '@/lib/supabase';

const h = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;

/** Hotel month report: who worked at a hotel, hours, overtime, late and missed. Excel (CSV) and print to PDF. */
export default function HotelReportPage() {
  return <Suspense><Report /></Suspense>;
}

function Report() {
  const params = useSearchParams();
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [hotelId, setHotelId] = useState('');
  const [month, setMonth] = useState(monthParam(params.get('month'), thisMonth()));
  const [rows, setRows] = useState<HotelMonthRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { listHotels(supabase(), { activeOnly: true }).then((x) => { setHotels(x); setHotelId((x.find((y) => y.id === params.get('hotel')) ?? x[0])?.id ?? ''); }).catch((e) => setError(e.message)); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!hotelId) return;
    setRows(null);
    setError(null);
    hotelMonthReport(supabase(), hotelId, month).then(setRows).catch((e) => { setRows([]); setError(e.message); });
  }, [hotelId, month]);

  const hotel = hotels.find((x) => x.id === hotelId);
  const monthName = monthTitle(month);
  const t = (rows ?? []).reduce((a, r) => ({ du: a.du + r.duties, d: a.d + r.days_worked, m: a.m + r.worked_minutes, o: a.o + r.overtime_minutes, l: a.l + r.late_count, x: a.x + r.missed }), { du: 0, d: 0, m: 0, o: 0, l: 0, x: 0 });
  const download = () => {
    if (!rows || !hotel) return;
    const blob = new Blob(['\uFEFF' + hotelMonthCsv(rows, hotel.name, monthName)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${hotel.short_name.replace(/\W+/g, '-')}-${month.slice(0, 7)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <>
      <div className="head">
        <div>
          <h1>{hotel ? `${hotel.name}, ${monthName}` : 'Hotel month report'}</h1>
          <p>Who worked there, hours, overtime, late and missed. For the hotel's invoice.</p>
        </div>
        <div className="row no-print">
          <button className="btn plain" disabled={!rows?.length} onClick={download}>Download for Excel</button>
          <button className="btn dark" disabled={!rows?.length} onClick={() => window.print()}>Print or save as PDF</button>
        </div>
      </div>
      <div className="row no-print" style={{ marginBottom: 20 }}>
        <label className="field" style={{ minWidth: 240 }}>Hotel
          <select value={hotelId} onChange={(e) => setHotelId(e.target.value)}>{hotels.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        </label>
        <button className="btn quiet" aria-label="Month before" onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
        <b>{monthName}</b>
        <button className="btn quiet" aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="stats4">
        <div className="stat dark"><div className="label">Hours worked</div><div className="big">{h(t.m)}</div><div className="sub">{`${t.d} of ${t.du} days worked`}</div></div>
        <div className="stat"><div className="label">Overtime</div><div className="big">{h(t.o)}</div></div>
        <div className="stat sun"><div className="label">Times late</div><div className="big">{t.l}</div></div>
        <div className={`stat ${t.x ? 'bad' : 'good'}`}><div className="label">Missed</div><div className="big">{t.x}</div></div>
      </div>
      <div className="card table-card scroll">
        <table className="list">
          <thead><tr><th>Staff no</th><th>Name</th><th>Job</th><th className="num">Duties</th><th className="num">Days worked</th><th className="num">Hours</th><th className="num">Overtime</th><th className="num">Late</th><th className="num">Missed</th></tr></thead>
          <tbody>
            {!rows ? <tr><td colSpan={9} className="muted">Loading</td></tr> : rows.map((r) => (
              <tr key={r.employee_id}>
                <td>{r.staff_no}</td><td>{r.full_name}</td><td>{r.job_role}</td>
                <td className="num">{r.duties}</td><td className="num">{r.days_worked}</td><td className="num">{h(r.worked_minutes)}</td>
                <td className="num">{h(r.overtime_minutes)}</td><td className="num">{r.late_count ? `${r.late_count} (${r.late_minutes} min)` : '0'}</td>
                <td className={`num${r.missed ? ' warn' : ''}`}>{r.missed}</td>
              </tr>
            ))}
            {rows && rows.length > 0 && (
              <tr className="total"><td /><td>Total</td><td /><td className="num">{t.du}</td><td className="num">{t.d}</td><td className="num">{h(t.m)}</td><td className="num">{h(t.o)}</td><td className="num">{t.l}</td><td className="num">{t.x}</td></tr>
            )}
            {rows?.length === 0 && <tr><td colSpan={9} className="muted">No duties at this hotel in this month.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
