'use client';
import { useMemo } from 'react';
import type { ControlHour } from '@workforce/api';
import { skyline } from '@workforce/tokens';

const hour = (h: number) => `${String(h).padStart(2, '0')}:00`;
type Props = { hours: ControlHour[]; nowHour: number | null; at: number | null };
const W = 760, H = 250;

/**
 * The day at every hotel as a city: each hour is a tower, as tall as the number of people on the roster. Lit windows
 * are people who are there, open floors on top are empty places. Hover, tap or tab to a tower for its numbers.
 */
export function CityChart({ hours, nowHour, at, onAt }: Props & { onAt: (h: number | null) => void }) {
  const c = useMemo(() => skyline(hours, nowHour, W, H), [hours, nowHour]);
  return (
    <figure onPointerLeave={() => onAt(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="People needed, on the roster and there, for each hour of the day">
        <path className="t-later" d={c.later} /><path className="w-later" d={c.laterDark} />
        <path className="t-past" d={c.past} /><path className="w-dark" d={c.dark} /><path className="w-lit" d={c.lit} />
        <path className="t-now" d={c.now} /><path className="w-now-dark" d={c.nowDark} /><path className="w-now" d={c.nowLit} />
        <path className="t-open" d={c.open} />
        {hours.map((x, i) => (
          <rect key={x.h} x={c.towers[i]!.x} y={0} width={c.towers[i]!.w} height={H} rx={6} className={at === i ? 'hit on' : 'hit'} tabIndex={0}
            aria-label={`${hour(x.h)}: ${x.here ?? 0} there, ${x.planned} on the roster, ${x.needed} needed`}
            onPointerEnter={() => onAt(i)} onPointerDown={() => onAt(i)} onFocus={() => onAt(i)} onBlur={() => onAt(null)} />
        ))}
      </svg>
    </figure>
  );
}

/** The street below the city: the numbers of the hour now, or of the tower you point at, and the hours of the day. */
export function HourRead({ hours, nowHour, at }: Props) {
  const x = hours[at ?? nowHour ?? 12];
  return (
    <div className="street">
      <span className="read" aria-live="polite">
        {x && <>{at === null && nowHour !== null ? <i>Now</i> : <b>{hour(x.h)}</b>} {x.here !== null && <><b>{x.here}</b> there, </>}<b>{x.planned}</b> on the roster, <b>{x.needed}</b> needed</>}
      </span>
      <span className="hours" aria-hidden="true">{[0, 6, 12, 18, 24].map((h) => <span key={h}>{hour(h)}</span>)}</span>
    </div>
  );
}

export function CityKey() {
  return (
    <p className="citykey">
      <span>Each tower is one hour, as tall as the people on the roster</span>
      <span><i className="now" />Now</span><span><i className="later" />Later today</span><span><i className="open" />Empty places</span>
    </p>
  );
}
