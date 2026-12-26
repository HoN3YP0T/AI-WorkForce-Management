'use client';
import Link from 'next/link';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import {
  askMissing, autoToday, controlRoom, countsLine, emptyByHotel, homeInsights, insightLine, prepareWeek, remindUnseen, requestsCount, todayByHotel, todayTotals,
  type AutoToday, type ControlMissing, type ControlRoom, type HomeInsights, type HotelToday, type RequestCounts, type TodayTotals,
} from '@workforce/api';
import { DOC_LABELS, WEEKDAY_SHORT, dubaiDate, dubaiTime, dubaiToday, formatDate, isoWeekday, longDay, minutesText, rangeText, addDays, type DocType } from '@workforce/validation';
import { DonePanel } from '@/components/done-panel';
import { CityChart, CityKey, HourRead } from '@/components/city-chart';
import { Insights } from '@/components/insights';
import { Av } from '@/components/person';
import { Replace } from '@/components/replace';
import { can, useProfile } from '@/components/session';
import { supabase } from '@/lib/supabase';

const REFRESH_MS = 30_000;
const INSIGHTS_MS = 5 * 60_000; // these change slowly
const SHOW = 6;

/** Today: the whole operation on one screen. What needs someone comes first, and is fixed right here. */
export default function TodayPage() {
  const p = useProfile();
  const plans = can(p, 'owner', 'operations');
  const office = can(p, 'owner', 'hr', 'operations', 'accountant');
  const [c, setC] = useState<ControlRoom | null>(null);
  const [hotels, setHotels] = useState<HotelToday[]>([]);
  const [totals, setTotals] = useState<TodayTotals | null>(null);
  const [auto, setAuto] = useState<AutoToday | null>(null);
  const [counts, setCounts] = useState<RequestCounts | null>(null);
  const [know, setKnow] = useState<HomeInsights | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [msg, setMsg] = useState<{ error?: string; ok?: string }>({});
  const [busy, setBusy] = useState(false);
  const [hour, setHour] = useState<number | null>(null);

  const load = useCallback(async () => {
    const db = supabase();
    try {
      const [room, h, t, r, a] = await Promise.all([controlRoom(db), todayByHotel(db), todayTotals(db), office ? requestsCount(db) : Promise.resolve(null), plans ? autoToday(db) : Promise.resolve(null)]);
      setC(room); setHotels(h); setTotals(t); setCounts(r); setAuto(a);
      setMsg((m) => (m.error ? {} : m));
    } catch (e) { setMsg({ error: e instanceof Error ? e.message : String(e) }); }
  }, [office, plans]);
  useEffect(() => {
    load();
    const h = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    const back = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', back);
    return () => { clearInterval(h); document.removeEventListener('visibilitychange', back); };
  }, [load]);

  const loadKnow = useCallback(() => homeInsights(supabase()).then(setKnow).catch((e) => setMsg({ error: e instanceof Error ? e.message : String(e) })), []);
  useEffect(() => {
    loadKnow();
    const h = setInterval(() => { if (!document.hidden) loadKnow(); }, INSIGHTS_MS);
    return () => clearInterval(h);
  }, [loadKnow]);

  const empty = useMemo(() => emptyByHotel(c?.empty ?? []), [c]);
  if (!c || !totals) return msg.error ? <p className="error">{msg.error}</p> : <p className="muted">Loading</p>;

  const today = dubaiToday();
  // People missing from a shift today come before those who already say they cannot come tomorrow.
  const later = (m: ControlMissing) => Number(dubaiDate(m.starts_at) > today);
  const gone = c.missing.filter((m) => !m.cover).sort((a, b) => later(a) - later(b));
  const covered = c.missing.filter((m) => m.cover);
  const emptyPlaces = empty.reduce((a, x) => a + x.missing, 0);
  const pct = c.needed ? Math.round((c.filled / c.needed) * 100) : 100;
  const next = c.days.find((d) => d.date > today && d.sent > 0);
  const unseen = next ? next.sent - next.confirmed : 0;
  const nowHour = Number(dubaiTime(new Date()).slice(0, 2));
  const now = c.date === today ? nowHour : null;
  // Urgent things first: people who are not there, then empty places by start time.
  const queue: ({ kind: 'person'; m: ControlMissing } | { kind: 'empty'; x: (typeof empty)[number] })[] = [
    ...gone.map((m) => ({ kind: 'person' as const, m })), ...empty.map((x) => ({ kind: 'empty' as const, x }))];
  const shown = all ? queue : queue.slice(0, SHOW);

  const act = async (fn: () => Promise<string>) => {
    setBusy(true);
    try { const ok = await fn(); setMsg({ ok }); await load(); }
    catch (e) { setMsg({ error: e instanceof Error ? e.message : String(e) }); }
    setBusy(false);
  };
  const persons = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;
  const remind = () => act(async () => {
    const n = next ? await remindUnseen(supabase(), next.date) : 0;
    return n ? `Asked ${persons(n)} to confirm.` : 'Everyone with a login was already asked in the last 2 hours.';
  });
  const toAsk = gone.filter((m) => m.started && !m.asked_at && !m.report).length;
  const askAll = () => act(async () => { const n = await askMissing(supabase()); return n ? `Asked ${persons(n)} if they are coming.` : 'Everyone was already asked.'; });
  const week = auto?.next_week;
  const prepare = () => act(async () => {
    const r = await prepareWeek(supabase(), week!.week_start);
    return `Next week is ready: ${r.drafts.toLocaleString('en-US')} shifts planned, ${r.empty} places still empty. Check it and send it.`;
  });

  return (
    <>
      <section className="city">
        <div className="head">
          <div><h1>{greeting(nowHour)}</h1><p>{longDay(today)}, {dubaiTime(c.at)} <span className="live">Live</span></p>{know && <p className="line">{insightLine(know)}</p>}</div>
          <div className="row">
            {plans && <Link className="btn plain" href="/roster/message">Paste a hotel&rsquo;s message</Link>}
            {plans && <Link className="btn primary" href="/send">Send staff to a hotel</Link>}
          </div>
        </div>
        <div className="view">
          <div className="lead">
            <b>{c.on_shift.toLocaleString('en-US')}</b><span>people at work now</span>
            <dl>
              <div title={`${c.filled} of ${c.needed} places`}><dt>filled today</dt><dd>{pct}%</dd></div>
              <div><dt>start later</dt><dd>{c.start_later}</dd></div>
              <div><dt>came late</dt><dd>{c.late}</dd></div>
              {gone.length ? <a className="alert" href="#needs"><dt>not there</dt><dd>{gone.length}</dd></a> : <div><dt>not there</dt><dd>0</dd></div>}
            </dl>
          </div>
          <CityChart hours={c.hours} nowHour={now} at={hour} onAt={setHour} />
        </div>
        <HourRead hours={c.hours} nowHour={now} at={hour} />
      </section>
      <CityKey />
      {msg.error && <p className="error" role="alert">{msg.error}</p>}
      {msg.ok && <p className="ok" role="status">✓ {msg.ok}</p>}

      <Insights x={know} onDone={(m) => { setMsg(m); load(); loadKnow(); }} />

      <div className="split">
        <section className="card queue" id="needs">
          <div className="cardhead">
            <div><h2>{queue.length ? `${queue.length} ${queue.length === 1 ? 'thing needs' : 'things need'} someone` : 'Nothing needs you now'}</h2>
              <p className="muted">{gone.length} not there{covered.length > 0 ? ` and ${covered.length} replaced` : ''}, {emptyPlaces} empty places today and tomorrow</p></div>
            {plans && toAsk > 0 && <button className="btn quiet" disabled={busy} onClick={askAll}>Ask {toAsk === 1 ? 'them' : `all ${toAsk}`} if they are coming</button>}
          </div>
          {queue.length === 0 && <p className="allgood">✓ Every place is filled and everyone due is in.</p>}
          <ul>
            {shown.map((q) => (q.kind === 'person' ? (
              <Fragment key={q.m.duty_id}>
                <li className={open === q.m.duty_id ? 'open' : ''}>
                  <Av name={q.m.full_name} />
                  <span className="mid"><b>{q.m.full_name}</b><span className="muted">{q.m.job_role}, {q.m.hotel_short}, {dubaiDate(q.m.starts_at) === today ? '' : 'tomorrow '}{dubaiTime(q.m.starts_at)} to {dubaiTime(q.m.ends_at)}{q.m.report_note ? `. "${q.m.report_note}"` : ''}</span>
                    {(q.m.asked_at || q.m.offered > 0) && <span className="asked">{askedLine(q.m)}</span>}</span>
                  <span className="tagline warn">{q.m.report === 'cannot_come' ? 'Cannot come' : q.m.report === 'late' ? `Late, ${q.m.report_minutes} min` : `${minutesText(q.m.minutes_late)} late`}</span>
                  <a className="btn quiet" href={`tel:${q.m.phone.replace(/\s/g, '')}`}>Call</a>
                  {plans && <button className="btn dark" aria-expanded={open === q.m.duty_id} onClick={() => setOpen(open === q.m.duty_id ? null : q.m.duty_id)}>{open === q.m.duty_id ? 'Close' : 'Replace'}</button>}
                </li>
                {open === q.m.duty_id && <li className="body"><Replace m={q.m} onDone={(ok) => { setOpen(null); setMsg({ ok }); load(); }} /></li>}
              </Fragment>
            ) : (
              <li key={q.x.hotel_id}>
                <span className="av coral">{q.x.missing}</span>
                <span className="mid"><b>{q.x.missing} empty in {q.x.hotel_short}</b><span className="muted">{q.x.list.slice(0, 3).map((y) => `${y.missing} ${y.job_role.toLowerCase()}, ${y.work_date === today ? '' : 'tomorrow '}${dubaiTime(y.starts_at)}`).join('. ')}{q.x.list.length > 3 ? `. ${q.x.list.length - 3} more shifts` : ''}</span></span>
                {plans && <Link className="btn dark" href={`/send?hotel=${q.x.hotel_id}&date=${q.x.first.work_date}`}>Send staff</Link>}
              </li>
            )))}
          </ul>
          {queue.length > SHOW && <div className="pager"><button className="btn quiet" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${queue.length}`}</button></div>}
        </section>

        <div className="stack">
          {auto && <DonePanel a={auto} owner={can(p, 'owner')} />}
          {week && (week.drafts > 0 || (auto?.on.next_week && (week.sent === 0 || week.no_days > 0))) && (
            <section className="card slim">
              <div><b>{week.no_days ? `Pick next week’s days for ${week.no_days} ${week.no_days === 1 ? 'hotel' : 'hotels'}` : week.drafts ? `Next week is ready: ${week.drafts.toLocaleString('en-US')} shifts` : 'Next week is not planned yet'}</b>
                <span className="muted">{rangeText(week.week_start, addDays(week.week_start, 6))}{week.drafts ? `. ${week.no_days ? `The other hotels are ready, ${week.drafts.toLocaleString('en-US')} shifts` : week.empty ? `${week.empty} places still empty` : 'Every place is filled'}` : week.no_days ? '. Then one press finds the people' : '. One press copies this week and fills the gaps'}</span></div>
              {week.no_days ? <Link className="btn dark" href={`/roster/schedule?week=${week.week_start}`}>Pick days</Link>
                : week.drafts ? <Link className="btn dark" href={`/roster?week=${week.week_start}`}>Check and send</Link>
                : <button className="btn dark" disabled={busy} onClick={prepare}>{busy ? 'Working…' : 'Prepare it'}</button>}
            </section>
          )}
          {auto && auto.papers > 0 && can(p, 'owner', 'hr') && (
            <section className="card slim"><div><b>{auto.papers} new {auto.papers === 1 ? 'paper' : 'papers'} to confirm</b><span className="muted">Sent by staff as photos</span></div><Link className="btn quiet" href="/documents">Open</Link></section>
          )}
          <section className="card">
            <h2>Next 7 days</h2>
            <ul className="week7">
              {c.days.map((d) => {
                const f = d.needed ? d.filled / d.needed : 0;
                return (
                  <li key={d.date} title={d.needed ? `${d.filled} of ${d.needed} places filled, ${d.confirmed} of ${d.sent} confirmed` : 'Nobody is sent yet'}>
                    <span className="d">{d.date === today ? 'Today' : `${WEEKDAY_SHORT[isoWeekday(d.date) - 1]} ${Number(d.date.slice(8))}`}</span>
                    <span className={`bar${d.needed ? '' : ' none'}`}><i style={{ width: `${f * 100}%` }} /></span>
                    <span className={`n${d.filled < d.needed ? ' warn' : ''}`}>{d.filled < d.needed ? `${d.needed - d.filled} empty` : d.needed ? `${d.filled} going` : '–'}</span>
                    <span className="s">{d.drafts ? `${d.drafts} not sent` : ''}</span>
                  </li>
                );
              })}
            </ul>
          </section>
          {next && unseen > 0 && (
            <section className="card slim">
              <div><b>{unseen} of {next.sent} have not confirmed {longDay(next.date).split(' ')[0]}</b><span className="muted">They have not opened their duty yet.</span></div>
              {plans && <button className="btn quiet" disabled={busy} onClick={remind}>Remind them</button>}
            </section>
          )}
          {counts && counts.total > 0 && (
            <section className="card slim"><div><b>{counts.total} {counts.total === 1 ? 'request' : 'requests'} waiting</b><span className="muted">{countsLine(counts)}</span></div><Link className="btn quiet" href="/requests">Open</Link></section>
          )}
          {c.blocked.length > 0 && !know?.papers && (
            <section className="card slim">
              <div><b>{c.blocked.length} on the roster with papers running out</b>
                <span className="muted">{c.blocked.slice(0, 2).map((b) => `${b.full_name}, ${DOC_LABELS[b.doc_type as DocType] ?? b.doc_type}, ${formatDate(b.expires_on)}`).join('. ')}</span></div>
              <Link className="btn quiet" href="/documents">Open</Link>
            </section>
          )}
          {can(p, 'owner', 'accountant') && (
            <section className="card slim"><div><b>Salaries in {totals.days_to_salary === 1 ? '1 day' : `${totals.days_to_salary} days`}</b><span className="muted">Due {formatDate(totals.salary_due_on)}, through {totals.salary_through}</span></div><Link className="btn quiet" href="/payroll">Open</Link></section>
          )}
        </div>
      </div>

      <section className="card" style={{ marginTop: 20 }}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 16 }}>
          <h2>{hotels.length} hotels now</h2>
          <span className="tilekey"><span><i className="full" />Full</span><span><i className="few" />1 to 2 short</span><span><i className="many" />3 or more short</span></span>
        </div>
        <div className="tiles">
          {[...hotels].sort((a, b) => gap(b) - gap(a) || a.hotel_name.localeCompare(b.hotel_name)).map((h) => {
            const g = gap(h);
            const body = <><b>{h.hotel_short}</b><span className="n">{g ? `${g} short` : 'Full'}</span><span className="s">{h.clocked_in} in{h.not_arrived ? `, ${h.not_arrived} not there` : ''}</span></>;
            const cls = `tile ${g === 0 ? 'full' : g < 3 ? 'few' : 'many'}`;
            const title = `${h.hotel_name}: ${h.posts_filled} of ${h.posts_needed} places filled, ${h.clocked_in} clocked in, ${h.start_later} start later`;
            return office ? <Link key={h.hotel_id} className={cls} title={title} href={`/attendance?hotel=${h.hotel_id}`}>{body}</Link> : <div key={h.hotel_id} className={cls} title={title}>{body}</div>;
          })}
        </div>
      </section>
    </>
  );
}

const askedLine = (m: ControlMissing) => [m.asked_at && !m.report ? `Asked at ${dubaiTime(m.asked_at)}, no answer yet` : null,
  m.offered > 0 ? `offered to ${m.offered} free ${m.offered === 1 ? 'person' : 'people'}` : null].filter(Boolean).join(', ').replace(/^o/, 'O');
const greeting = (h: number) => (h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening');
const gap = (h: HotelToday) => Math.max(0, h.posts_needed - h.posts_filled);
