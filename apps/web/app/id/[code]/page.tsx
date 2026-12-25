'use client';
import { checkStaffId, type IdCheck } from '@workforce/api';
import { colors } from '@workforce/tokens';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit', hour12: false });
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { timeZone: 'Asia/Dubai', weekday: 'short', day: 'numeric', month: 'short' });

/** Public page that hotel security opens by scanning a staff ID. No login needed. */
export default function CheckId() {
  const { code } = useParams<{ code: string }>();
  const [r, setR] = useState<IdCheck | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    checkStaffId(supabase(), decodeURIComponent(code)).then(setR).catch(() => setError(true));
  }, [code]);

  const page: React.CSSProperties = { minHeight: '100vh', background: '#FBFAF7', color: '#0C1330', fontFamily: 'Figtree, system-ui, sans-serif', padding: '24px 18px', boxSizing: 'border-box' };
  const box: React.CSSProperties = { maxWidth: 440, margin: '0 auto' };
  const card: React.CSSProperties = { background: '#FFFFFF', borderRadius: 24, border: '1px solid #ECE8E0', padding: 20, marginTop: 14 };
  const banner = (ok: boolean, title: string, sub: string) => (
    <div style={{ background: ok ? '#0B6B42' : '#D93A16', color: '#FFFFFF', borderRadius: 24, padding: 20, display: 'flex', alignItems: 'center', gap: 14 }}>
      <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="2.5" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />{ok ? <path d="M7.5 12.5l3 3 6-6.5" /> : <path d="M8 8l8 8M16 8l-8 8" />}
      </svg>
      <div><div style={{ fontSize: 24, fontWeight: 700 }}>{title}</div><div style={{ fontSize: 14, opacity: 0.92 }}>{sub}</div></div>
    </div>
  );

  return (
    <main style={page}>
      <div style={box}>
        <div style={{ fontWeight: 700, letterSpacing: 2, color: colors.main, fontSize: 13, marginBottom: 14 }}>STAFF CHECK</div>
        {!r && !error && <p style={{ color: '#5A6078' }}>Checking…</p>}
        {error && (<>{banner(false, 'Could not check', 'Check the internet and scan again')}</>)}
        {r?.valid && (
          <>
            {banner(true, 'Valid staff', 'Works for this company')}
            <div style={{ ...card, textAlign: 'center' }}>
              <div style={{ fontSize: 24, fontWeight: 700 }}>{r.full_name}</div>
              <div style={{ color: '#5A6078', marginTop: 4 }}>{r.job} · No. {r.staff_no}</div>
            </div>
            <div style={card}>
              <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1, color: '#5A6078' }}>DUTY</div>
              {r.duty ? (
                <>
                  <div style={{ fontSize: 18, fontWeight: 600, marginTop: 4 }}>{r.duty.hotel}</div>
                  <div style={{ color: '#5A6078' }}>{day(r.duty.starts_at)}, {time(r.duty.starts_at)} to {time(r.duty.ends_at)}</div>
                </>
              ) : <div style={{ marginTop: 4 }}>No duty given for today</div>}
            </div>
            <p style={{ fontSize: 13, color: '#5A6078', marginTop: 14 }}>
              Checked {r.checked_at ? `${day(r.checked_at)} at ${time(r.checked_at)}` : 'just now'}. Match the name with the person in front of you.
            </p>
          </>
        )}
        {r && !r.valid && (
          <>
            {banner(false, 'Not valid', 'Do not let this person in')}
            <div style={card}>
              <div style={{ fontSize: 17, fontWeight: 600 }}>
                {r.reason === 'old' ? 'This code is old.' : r.reason === 'left' ? 'This person no longer works for this company.' : 'This is not a staff code from this company.'}
              </div>
              <div style={{ color: '#5A6078', marginTop: 8, fontSize: 15 }}>
                {r.reason === 'old' ? 'Ask them to open My staff ID again and scan the new code. A screenshot or photo of an old code shows this page.' : 'Please call the company office.'}
              </div>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
