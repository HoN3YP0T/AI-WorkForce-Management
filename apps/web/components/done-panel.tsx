'use client';
import Link from 'next/link';
import { autoLine, type AutoToday } from '@workforce/api';
import { dubaiTime } from '@workforce/validation';

/** What the program did by itself today, newest first. */
export function DonePanel({ a, owner }: { a: AutoToday; owner: boolean }) {
  const on = Object.values(a.on).filter(Boolean).length;
  return (
    <section className="card donefor">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2>Done for you today</h2>
        {owner && <Link href="/settings/automatic">Change</Link>}
      </div>
      {a.done.length === 0
        ? <p className="muted">{on ? 'Nothing was needed yet. It checks every 5 minutes.' : 'The automatic part is off.'}</p>
        : (
          <ul>
            {a.done.map((d, i) => {
              const t = autoLine(d);
              return <li key={`${d.kind}${i}`}><span className="tick" aria-hidden="true">✓</span><span><b>{t.title}</b><span className="muted">{t.sub}</span></span><time>{dubaiTime(d.at)}</time></li>;
            })}
          </ul>
        )}
    </section>
  );
}
