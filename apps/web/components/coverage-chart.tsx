'use client';
import { useState } from 'react';
import type { ControlHour } from '@workforce/api';

const hour = (h: number) => `${String(h).padStart(2, '0')}:00`;

/**
 * The day at every hotel, hour by hour. Bars: people on the roster; the bright part is who is really there.
 * The line is how many people the hotels need. Hover, tap or tab to an hour for its numbers.
 */
export function CoverageChart({ hours, nowHour }: { hours: ControlHour[]; nowHour: number | null }) {
  const [at, setAt] = useState<number | null>(null);
  const W = 720, H = 232, base = 204, top = 12;
  const max = Math.max(1, ...hours.map((x) => Math.max(x.needed, x.planned, x.here ?? 0)));
  const step = W / 24;
  const y = (n: number) => base - (n / max) * (base - top);
  const line = hours.map((x, i) => `${i ? 'L' : 'M'}${i * step} ${y(x.needed)}H${(i + 1) * step}`).join('');
  const shown = hours[at ?? nowHour ?? 12];
  const bar = (x: number, n: number) => {
    const t = y(n), w = step - 6, r = Math.min(4, (base - t) / 2);
    return `M${x} ${base}V${t + r}Q${x} ${t} ${x + r} ${t}H${x + w - r}Q${x + w} ${t} ${x + w} ${t + r}V${base}Z`;
  };
  return (
    <figure className="coverage" onPointerLeave={() => setAt(null)}>
      <figcaption>
        <span className="key"><i className="here" />There now</span>
        <span className="key"><i className="plan" />On the roster</span>
        <span className="key"><i className="need" />Needed</span>
        {shown && <span className="read" aria-live="polite"><b>{hour(shown.h)}</b> {shown.here != null && <><b>{shown.here}</b> there, </>}<b>{shown.planned}</b> on the roster, <b>{shown.needed}</b> needed</span>}
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="People needed, on the roster and there, for each hour of the day">
        <line x1="0" x2={W} y1={base} y2={base} className="axis" />
        {hours.map((x, i) => (
          <g key={x.h} className={at === i ? 'on' : ''}>
            {x.planned > 0 && <path d={bar(i * step + 3, x.planned)} className="plan" />}
            {!!x.here && <path d={bar(i * step + 3, x.here)} className="here" />}
          </g>
        ))}
        <path d={line} className="need" />
        {nowHour !== null && <g className="now"><line x1={(nowHour + 0.5) * step} x2={(nowHour + 0.5) * step} y1={top - 6} y2={base} /></g>}
        {hours.map((x, i) => (
          <rect key={x.h} x={i * step} y={0} width={step} height={H} className="hit" tabIndex={0} aria-label={`${hour(x.h)}: ${x.here ?? 0} there, ${x.planned} on the roster, ${x.needed} needed`}
            onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)} />
        ))}
        {[0, 6, 12, 18].map((h) => <text key={h} x={h * step + 3} y={H - 6}>{hour(h)}</text>)}
        <text x={W - 3} y={H - 6} textAnchor="end">24:00</text>
      </svg>
    </figure>
  );
}
