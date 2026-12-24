'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { attendanceTrend, insightCards, usePlannedEnd as setPlannedEnd, type HomeInsights, type InsightCard } from '@workforce/api';
import { WEEKDAY_SHORT, isoWeekday, longDay } from '@workforce/validation';
import { ask } from '@/components/ask';
import { Av } from '@/components/person';
import { can, useProfile } from '@/components/session';
import { savePicked } from '@/lib/picked';
import { supabase } from '@/lib/supabase';

/** With the attendance chart, which is two wide, this fills two rows of four. */
const SHOW = 6;

/** What is easy to miss in a large team, each with the one thing to do about it. */
export function Insights({ x, onDone }: { x: HomeInsights | null; onDone: (m: { ok?: string; error?: string }) => void }) {
  const p = useProfile();
  const router = useRouter();
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [who, setWho] = useState<InsightCard | null>(null);
  const cards = useMemo(() => (x ? insightCards(x) : []), [x]);
  const fills = can(p, 'owner', 'operations');

  const act = async (c: InsightCard) => {
    if (!c.act) return;
    const { kind } = c.act;
    if (kind === 'who') return setWho(c);
    if (kind === 'fill') return router.push('/roster/auto?days=7');
    if (kind === 'invoices') return router.push(`/invoices?month=${x!.money!.month}`);
    if (kind === 'duty' || kind === 'message') {
      savePicked(c.ids);
      return router.push(kind === 'duty' ? '/staff/duty' : `/staff/message?${new URLSearchParams({ picked: '1', title: c.message?.title ?? '', body: c.message?.body ?? '' })}`);
    }
    if (!(await ask(`Use the planned end time for ${c.ids.length === 1 ? 'this shift' : `these ${c.ids.length} shifts`}? The hours are then complete for the salaries, and each change stays in the history.`, 'Use the planned end'))) return;
    setBusy(c.key);
    try {
      const r = await setPlannedEnd(supabase(), c.ids);
      onDone(r.failed.length ? { error: `${r.failed[0]!.name}: ${r.failed[0]!.reason}` } : { ok: `The planned end is used for ${r.done} ${r.done === 1 ? 'shift' : 'shifts'}.` });
    } catch (e) { onDone({ error: e instanceof Error ? e.message : String(e) }); }
    setBusy(null);
    setWho(null);
  };

  if (!x) return <section className="insights" aria-busy="true"><h2>Worth knowing</h2><div className="grid"><div className="ins trend wait" />{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="ins wait" />)}</div></section>;
  const shown = all ? cards : cards.slice(0, SHOW);
  return (
    <section className="insights">
      <div className="row between"><h2>Worth knowing</h2>
        {cards.length > SHOW && <button className="linklike" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${cards.length - SHOW} more`}</button>}</div>
      <div className="grid">
        <TrendCard x={x} linked={can(p, 'owner', 'hr', 'operations', 'accountant')} />
        {shown.map((c) => (
          <article key={c.key} className={`ins ${c.tone}`}>
            {c.who.length > 0 && c.act?.kind !== 'who' && (
              <button className="faces" aria-label={`See who: ${c.whoTitle}`} title="See who" onClick={() => setWho(c)}>
                {c.who.slice(0, 3).map((w) => <Av key={w.key} name={w.name} size={32} />)}{c.who.length > 3 && <span className="av rest">+{c.who.length - 3}</span>}
              </button>
            )}
            <h3><b>{c.big}</b> {c.title}</h3>
            {c.bars.length > 0 && (
              <ul className="most">
                {c.bars.map((b) => {
                  const line = <><span>{b.label}</span><i><i style={{ width: `${(b.n / c.bars[0]!.n) * 100}%` }} /></i><b>{b.n}</b></>;
                  return <li key={b.id}>{fills ? <Link href={`/roster/auto?hotel=${b.id}&days=7`} title={`Fill ${b.label}`}>{line}</Link> : <span>{line}</span>}</li>;
                })}
              </ul>
            )}
            {c.note && <p>{c.note}</p>}
            {c.act && <div className="foot"><button className="btn" disabled={busy === c.key} onClick={() => act(c)}>{busy === c.key ? 'Working…' : c.act.label}</button></div>}
          </article>
        ))}
      </div>
      {who && <WhoBox c={who} busy={busy === who.key} onAct={() => act(who)} onClose={() => setWho(null)} />}
    </section>
  );
}

/** Late and missing for each of the last 14 days and today, against what is usual here. */
function TrendCard({ x, linked }: { x: HomeInsights; linked: boolean }) {
  const t = useMemo(() => attendanceTrend(x), [x]);
  const [at, setAt] = useState<number | null>(null);
  const top = Math.max(4, ...t.days.map((d) => d.pct), t.usual ?? 0) * 1.08;
  const last = t.days.length - 1;
  const d = t.days[at ?? last]!;
  return (
    <article className={`ins trend ${t.mood ?? ''}`}>
      <h3>{t.title}</h3>
      <p>{t.sub} {t.hotels}</p>
      <div className="plot" onPointerLeave={() => setAt(null)}>
        {t.usual !== null && <span className="usual" style={{ bottom: `${(t.usual / top) * 100}%` }}><em>Usual {t.usual}%</em></span>}
        {t.days.map((y, i) => {
          const bar = <span className="col">{y.gonePct > 0 && <i className="gone" style={{ height: `${(y.gonePct / top) * 100}%` }} />}{y.latePct > 0 && <i className="late" style={{ height: `${(y.latePct / top) * 100}%` }} />}</span>;
          const props = { className: at === i ? 'on' : '', 'aria-label': `${longDay(y.date)}: ${y.late} late and ${y.gone} missing of ${y.due}`, onPointerEnter: () => setAt(i), onFocus: () => setAt(i), onBlur: () => setAt(null) };
          return linked ? <Link key={y.date} href={`/attendance?date=${y.date}`} {...props}>{bar}</Link> : <span key={y.date} tabIndex={0} role="img" {...props}>{bar}</span>;
        })}
      </div>
      <div className="days" aria-hidden="true">{t.days.map((y, i) => <span key={y.date} className={i === last ? 'today' : ''}>{i === last ? 'Now' : `${WEEKDAY_SHORT[isoWeekday(y.date) - 1]!.slice(0, 2)}`}</span>)}</div>
      <p className="read" aria-live="polite">
        <b>{at === null || at === last ? 'Today' : longDay(d.date)}</b>
        <span><i className="late" />{d.late} late</span><span><i className="gone" />{d.gone} missing</span><span>of {d.due.toLocaleString('en-US')} {at === null || at === last ? 'started so far' : 'shifts'}</span>
      </p>
    </article>
  );
}

/** The people behind a number: who they are, what it is about, and a way to reach them. */
function WhoBox({ c, busy, onAct, onClose }: { c: InsightCard; busy: boolean; onAct: () => void; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!box.current?.open) box.current?.showModal(); }, []);
  return (
    <dialog ref={box} className="ask whobox" aria-labelledby="who-title" onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === box.current) onClose(); }}>
      <div className="whohead"><h2 id="who-title">{c.whoTitle}</h2><button className="btn quiet" onClick={onClose}>Close</button></div>
      <ul>
        {c.who.map((w) => (
          <li key={w.key}><Av name={w.name} />
            <span className="mid"><Link href={`/staff/${w.employee_id}`}>{w.name}</Link><span className="muted">{w.sub}</span></span>
            <span className="val">{w.value}</span><a className="btn quiet" href={`tel:${w.phone.replace(/\s/g, '')}`}>Call</a></li>
        ))}
      </ul>
      {c.act && c.act.kind !== 'who' && <div className="row"><button className="btn primary" disabled={busy} onClick={onAct}>{busy ? 'Working…' : c.act.label}</button></div>}
    </dialog>
  );
}
