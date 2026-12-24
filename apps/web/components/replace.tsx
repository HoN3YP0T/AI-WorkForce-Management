'use client';
import { useEffect, useState } from 'react';
import { coverDuty, coverOptions, coverStart, type ControlMissing, type CoverOption } from '@workforce/api';
import { dubaiTime } from '@workforce/validation';
import { supabase } from '@/lib/supabase';

const initials = (n: string) => n.split(/\s+/).filter(Boolean).map((x) => x[0]).slice(0, 2).join('').toUpperCase();

/** The best free people for someone's shift. One tap gives them the duty and tells them. */
export function Replace({ m, onDone }: { m: ControlMissing; onDone: (text: string) => void }) {
  const [travel, setTravel] = useState(45);
  const [list, setList] = useState<CoverOption[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const started = new Date(m.starts_at).getTime() <= Date.now();
  const from = coverStart(m.starts_at, travel);
  useEffect(() => { coverOptions(supabase(), m.duty_id, coverStart(m.starts_at)).then(setList).catch((e) => setError(e.message)); }, [m.duty_id, m.starts_at]);

  return (
    <div className="replace">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <b>{started ? `Replacement from ${dubaiTime(from)} to ${dubaiTime(m.ends_at)}` : `Replacement for ${dubaiTime(m.starts_at)} to ${dubaiTime(m.ends_at)}`}</b>
        {started && (
          <span className="pickrow">{[15, 45, 90].map((n) => <button key={n} className={travel === n ? 'on' : ''} onClick={() => setTravel(n)}>In {n} min</button>)}</span>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!list ? !error && <p className="muted">Finding free people</p> : (
        <ul>
          {list.map((c, i) => (
            <li key={c.employee_id}>
              <span className="av">{initials(c.full_name)}</span>
              <span className="mid"><b>{c.full_name}{i === 0 && <span className="badge good">Best</span>}</b>
                <span className="muted">{c.times_at_hotel ? `Knows ${m.hotel_short}, ${c.times_at_hotel} ${c.times_at_hotel === 1 ? 'shift' : 'shifts'}` : `First time at ${m.hotel_short}`}. {Math.round(c.week_minutes / 60)} h this week</span></span>
              <a className="btn quiet" href={`tel:${c.phone.replace(/\s/g, '')}`}>Call</a>
              <button className="btn dark" disabled={!!busy} onClick={async () => {
                setBusy(c.employee_id); setError(null);
                try { await coverDuty(supabase(), m.duty_id, c.employee_id, coverStart(m.starts_at, travel)); onDone(`${c.full_name} replaces ${m.full_name} at ${m.hotel_short} and was told.`); }
                catch (e) { setError(e instanceof Error ? e.message : String(e)); }
                setBusy(null);
              }}>{busy === c.employee_id ? 'Sending…' : 'Send'}</button>
            </li>
          ))}
          {list.length === 0 && <li className="muted">Nobody with this job is free today and within the hours. Offer it as an extra shift or call the hotel.</li>}
        </ul>
      )}
    </div>
  );
}
