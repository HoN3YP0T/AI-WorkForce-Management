'use client';
import { useEffect, useState } from 'react';
import { coverDuty, coverOptions, coverStart, offerCover, type ControlMissing, type CoverOption } from '@workforce/api';
import { dubaiTime } from '@workforce/validation';
import { supabase } from '@/lib/supabase';
import { Av } from '@/components/person';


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
      {list && list.length > 1 && (
        <p className="offer">
          <button className="btn quiet" disabled={!!busy} onClick={async () => {
            setBusy('offer'); setError(null);
            try { const n = await offerCover(supabase(), m.duty_id, 5); onDone(n ? `Offered to ${n} free ${n === 1 ? 'person' : 'people'}. The first to say yes gets the shift.` : 'The free people were already asked.'); }
            catch (e) { setError(e instanceof Error ? e.message : String(e)); }
            setBusy(null);
          }}>{busy === 'offer' ? 'Asking…' : 'Ask the best 5'}</button>
          <span className="muted">The first to say yes gets it. Or send one person now:</span>
        </p>
      )}
      {!list ? !error && <p className="muted">Finding free people</p> : (
        <ul>
          {list.map((c, i) => (
            <li key={c.employee_id}>
              <Av name={c.full_name} />
              <span className="mid"><b>{c.full_name}{i === 0 && <span className="badge good">Best</span>}</b>
                <span className="muted">{c.reason}. {Math.round(c.week_minutes / 60)} h this week</span></span>
              <a className="btn quiet" href={`tel:${c.phone.replace(/\s/g, '')}`}>Call</a>
              <button className="btn dark" disabled={!!busy} onClick={async () => {
                setBusy(c.employee_id); setError(null);
                try { await coverDuty(supabase(), m.duty_id, c.employee_id, coverStart(m.starts_at, travel)); onDone(`${c.full_name} replaces ${m.full_name} in ${m.hotel_short} and was told.`); }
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
