'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  countsLine, describeRequest, listExpiring, notArrived, openPosts, requestsCount, requestsWaiting, todayByHotel, todayTotals,
  type ExpiryRow, type HotelToday, type NotArrived, type OpenPost, type RequestCounts, type TodayTotals, type WaitingRequest,
} from '@workforce/api';
import { DOC_LABELS, dubaiTime, dubaiToday, formatDate, longDay, minutesText } from '@workforce/validation';
import { MANY_HOTELS } from '@/components/hotel-pick';
import { can, useProfile } from '@/components/session';
import { supabase } from '@/lib/supabase';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

type Data = {
  hotels: HotelToday[]; totals: TodayTotals; late: NotArrived[]; empty: OpenPost[]; docs: ExpiryRow[] | null;
  counts: RequestCounts | null; requests: WaitingRequest[] | null;
};

function age(at: string | null) {
  if (!at) return 'Nothing waiting';
  const days = Math.floor((Date.now() - new Date(at).getTime()) / 86_400_000);
  return days < 1 ? 'Oldest is from today' : `Oldest is ${days === 1 ? '1 day' : `${days} days`} old`;
}

function ShortBadge({ needed, filled }: { needed: number; filled: number }) {
  const short = needed - filled;
  if (needed === 0) return <span className="badge">No posts</span>;
  if (short <= 0) return <span className="badge full">Full</span>;
  return <span className="badge bad">{short} short</span>;
}

export default function OverviewPage() {
  const p = useProfile();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(new Date());
  const [allHotels, setAllHotels] = useState(false);
  const seesDocs = can(p, 'owner', 'hr', 'operations');
  const office = can(p, 'owner', 'hr', 'operations', 'accountant');

  const load = useCallback(async () => {
    const db = supabase();
    const today = dubaiToday();
    const [hotels, totals, late, empty, docs, counts, requests] = await Promise.all([
      todayByHotel(db), todayTotals(db), notArrived(db), openPosts(db, today, today),
      seesDocs ? listExpiring(db, 30) : Promise.resolve(null),
      office ? requestsCount(db) : Promise.resolve(null), office ? requestsWaiting(db) : Promise.resolve(null),
    ]);
    setData({ hotels, totals, late, empty: empty.filter((x) => x.missing > 0), docs, counts, requests });
    setNow(new Date());
  }, [seesDocs, office]);

  useEffect(() => {
    load().catch((e) => setError(e.message));
    const t = setInterval(() => load().catch(() => {}), 60_000); // live enough, light on data
    return () => clearInterval(t);
  }, [load]);

  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">Loading</p>;
  const { hotels, totals, late, empty, docs, counts, requests } = data;
  const sum = (k: keyof HotelToday) => hotels.reduce((a, h) => a + (h[k] as number), 0);
  const needed = sum('posts_needed');
  const filled = sum('posts_filled');
  const monthName = MONTHS[Number(totals.date.slice(5, 7)) - 1];
  const emptyCount = empty.reduce((a, x) => a + x.missing, 0);
  // With many hotels, the ones that need someone come first and the rest stay folded.
  const many = hotels.length > MANY_HOTELS;
  const needs = (h: HotelToday) => h.not_arrived * 2 + Math.max(0, h.posts_needed - h.posts_filled);
  const sorted = many ? [...hotels].sort((a, b) => needs(b) - needs(a) || a.hotel_name.localeCompare(b.hotel_name)) : hotels;
  const listed = many && !allHotels ? sorted.slice(0, MANY_HOTELS) : sorted;
  const troubled = hotels.filter((h) => needs(h) > 0).length;

  return (
    <>
      <div className="head">
        <div>
          <h1>Today</h1>
          <p>{longDay(totals.date)}, {dubaiTime(now)}</p>
        </div>
        <div className="row">
          {can(p, 'owner', 'hr') && <Link className="btn plain" href="/staff/new">Add staff</Link>}
          {can(p, 'owner', 'operations') && <Link className="btn primary" href="/roster/give">Give a duty</Link>}
        </div>
      </div>

      <div className="stats4">
        <div className="stat dark">
          <div className="label">Posts filled today</div>
          <div className="big">{filled.toLocaleString('en-US')} <small>of {needed.toLocaleString('en-US')}</small></div>
          <div className="sub">{needed - filled === 0 ? 'Every post is filled' : `${needed - filled} ${needed - filled === 1 ? 'post' : 'posts'} still empty`}</div>
        </div>
        <div className="stat">
          <div className="label">Staff off today</div>
          <div className="big">{totals.staff_off}</div>
          <div className="sub">No duty today</div>
        </div>
        {counts ? (
          <Link className="stat" href="/requests" style={{ textDecoration: 'none', color: 'inherit' }}>
            <div className="label">Requests waiting</div>
            <div className="big">{counts.total}</div>
            <div className="sub">{counts.total ? `${countsLine(counts)}. ${age(counts.oldest_at)}` : 'Nothing waiting for you'}</div>
          </Link>
        ) : (
          <div className="stat">
            <div className="label">Clocked in</div>
            <div className="big">{sum('clocked_in')}</div>
            <div className="sub">{sum('start_later')} start later, {sum('not_arrived')} not arrived</div>
          </div>
        )}
        <div className="stat">
          <div className="label">Until salaries are due</div>
          <div className="big">{totals.days_to_salary === 1 ? '1 day' : `${totals.days_to_salary} days`}</div>
          <div className="sub">{formatDate(totals.salary_due_on).replace(/ \d{4}$/, '')}, through {totals.salary_through}</div>
        </div>
      </div>

      <div className="card table-card scroll">
        <table className={`list${many ? ' tight' : ''}`}>
          <thead>
            <tr>
              <th>Hotel</th><th className="num">Posts filled</th><th className="num">Clocked in</th><th className="num">Start later</th>
              <th className="num">Not arrived</th><th>Status</th><th className="num">Hours in {monthName}</th>
            </tr>
          </thead>
          <tbody>
            {listed.map((h) => (
              <tr key={h.hotel_id}>
                <td>{office ? <Link href={`/roster?hotel=${h.hotel_id}`}>{h.hotel_name}</Link> : <b>{h.hotel_name}</b>}</td>
                <td className="num">{h.posts_filled} of {h.posts_needed}</td>
                <td className="num">{h.clocked_in}</td>
                <td className="num">{h.start_later}</td>
                <td className={`num${h.not_arrived ? ' warn' : ''}`}>{h.not_arrived}</td>
                <td><ShortBadge needed={h.posts_needed} filled={h.posts_filled} /></td>
                <td className="num">{Math.round(h.month_minutes / 60).toLocaleString('en-US')}</td>
              </tr>
            ))}
            {hotels.length === 0 && <tr><td colSpan={7} className="muted">No hotels yet. Add them under Hotels.</td></tr>}
            {hotels.length > 1 && (
              <tr className="total">
                <td>All {hotels.length} hotels</td>
                <td className="num">{filled} of {needed}</td>
                <td className="num">{sum('clocked_in')}</td>
                <td className="num">{sum('start_later')}</td>
                <td className="num">{sum('not_arrived')}</td>
                <td>{needed - filled > 0 ? `${needed - filled} short` : 'Full'}</td>
                <td className="num">{Math.round(sum('month_minutes') / 60).toLocaleString('en-US')}</td>
              </tr>
            )}
          </tbody>
        </table>
        {many && (
          <div className="pager">
            <span>{troubled === 0 ? 'Every hotel is full and everyone due is in.' : `${troubled} of ${hotels.length} hotels need someone.`}</span>
            <button className="btn quiet" onClick={() => setAllHotels(!allHotels)}>{allHotels ? 'Show fewer' : `Show all ${hotels.length} hotels`}</button>
          </div>
        )}
      </div>

      <div className="cards3">
        <div className="card mini">
          <h2>Not arrived <Link href="/attendance">See all {late.length}</Link></h2>
          {late.slice(0, 3).map((x) => (
            <div className="item" key={x.duty_id}>
              <div><b>{x.full_name}</b><span className="sub">{x.hotel_short}, {dubaiTime(x.starts_at)}</span></div>
              <div className="end warn">{minutesText(x.minutes_late)} late</div>
            </div>
          ))}
          {late.length === 0 && <div className="item muted">Everyone due so far has clocked in.</div>}
        </div>
        {requests ? (
          <div className="card mini">
            <h2>Requests <Link href="/requests">See all {requests.length}</Link></h2>
            {requests.slice(0, 3).map((r) => {
              const c = describeRequest(r);
              return (
                <div className="item" key={r.kind + r.id}>
                  <div><b>{r.full_name}</b><span className="sub">{c.line}</span></div>
                  <div className={`end${c.warn ? ' warn' : ''}`}>{c.ask}</div>
                </div>
              );
            })}
            {requests.length === 0 && <div className="item muted">Nothing is waiting for you.</div>}
          </div>
        ) : (
        <div className="card mini">
          <h2>Empty posts today <Link href="/roster">See all {emptyCount}</Link></h2>
          {empty.slice(0, 3).map((x) => (
            <div className="item" key={x.post_id}>
              <div><b>{x.hotel_short}</b><span className="sub">{x.department}, {dubaiTime(x.starts_at)} to {dubaiTime(x.ends_at)}</span></div>
              {can(p, 'owner', 'operations')
                ? <Link className="end warn" href={`/roster/fill?post=${x.post_id}&date=${x.work_date}`}>{x.missing} to fill</Link>
                : <div className="end warn">{x.missing} empty</div>}
            </div>
          ))}
          {empty.length === 0 && <div className="item muted">Every post is filled today.</div>}
        </div>
        )}
        {docs && (
          <div className="card mini">
            <h2>Documents to renew <Link href="/documents">See all {docs.length}</Link></h2>
            {docs.slice(0, 3).map((d) => (
              <div className="item" key={d.id}>
                <div><b>{d.full_name}</b><span className="sub">{DOC_LABELS[d.doc_type]}</span></div>
                <div className={`end${d.days_left <= 7 ? ' warn' : ''}`}>{d.days_left < 0 ? 'Expired' : formatDate(d.expires_on).replace(/ \d{4}$/, '')}</div>
              </div>
            ))}
            {docs.length === 0 && <div className="item muted">Nothing expires in the next 30 days.</div>}
          </div>
        )}
      </div>
    </>
  );
}
