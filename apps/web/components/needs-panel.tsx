'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { describeRequest, listExpiring, notArrived, openPosts, requestsWaiting } from '@workforce/api';
import { DOC_LABELS, dubaiTime, dubaiToday, minutesText } from '@workforce/validation';
import { can, useProfile } from '@/components/session';
import { supabase } from '@/lib/supabase';

type Need = { key: string; kind: string; text: string; href: string; go: string; warn: boolean };

/** Workspace look: what needs the office now, on every page (late staff, requests, empty places, documents). */
export function NeedsPanel() {
  const p = useProfile();
  const [needs, setNeeds] = useState<Need[] | null>(null);
  const office = can(p, 'owner', 'hr', 'operations', 'accountant');
  const seesDocs = can(p, 'owner', 'hr', 'operations');
  const fills = can(p, 'owner', 'operations');

  const load = useCallback(async () => {
    const db = supabase();
    const today = dubaiToday();
    const [late, requests, empty, docs] = await Promise.all([
      notArrived(db).catch(() => []),
      office ? requestsWaiting(db).catch(() => []) : Promise.resolve([]),
      openPosts(db, today, today).catch(() => []),
      seesDocs ? listExpiring(db, 14).catch(() => []) : Promise.resolve([]),
    ]);
    const out: Need[] = [];
    late.forEach((x) => out.push({ key: 'l' + x.duty_id, kind: 'Not arrived', warn: true, href: '/attendance', go: 'Open attendance',
      text: `${x.full_name}, ${x.hotel_short}, due ${dubaiTime(x.starts_at)}. ${minutesText(x.minutes_late)} late.` }));
    requests.forEach((r) => {
      const c = describeRequest(r);
      out.push({ key: 'r' + r.kind + r.id, kind: 'Request', warn: c.warn, href: '/requests', go: 'Review', text: `${r.full_name}: ${c.line}, ${c.ask}.` });
    });
    const short = empty.filter((x) => x.missing > 0);
    const byHotel = new Map<string, typeof short>();
    short.forEach((x) => byHotel.set(x.hotel_id, [...(byHotel.get(x.hotel_id) ?? []), x]));
    byHotel.forEach((list, id) => {
      const x = list[0]!;
      const total = list.reduce((a, y) => a + y.missing, 0);
      const one = list.length === 1;
      out.push({ key: 'e' + id, kind: total === 1 ? 'Empty place' : 'Empty places', warn: false,
        href: one && fills ? `/roster/fill?post=${x.post_id}&date=${x.work_date}` : `/roster?hotel=${id}`, go: one && fills ? 'Fill it' : 'Open roster',
        text: one ? `${x.hotel_short}, ${x.department}, ${dubaiTime(x.starts_at)} to ${dubaiTime(x.ends_at)}. ${total} to fill.`
          : `${x.hotel_short}: ${total} to fill today in ${list.length} shifts.` });
    });
    docs.forEach((d) => out.push({ key: 'd' + d.id, kind: 'Document', warn: d.days_left <= 7, href: '/documents', go: 'Open documents',
      text: `${d.full_name}: ${DOC_LABELS[d.doc_type]} ${d.days_left < 0 ? 'has expired' : d.days_left === 0 ? 'expires today' : `expires in ${d.days_left === 1 ? '1 day' : `${d.days_left} days`}`}.` }));
    setNeeds(out);
  }, [office, seesDocs, fills]);

  useEffect(() => {
    load().catch(() => setNeeds([]));
    const t = setInterval(() => load().catch(() => {}), 60_000);
    return () => clearInterval(t);
  }, [load]);

  return (
    <aside className="needs" aria-label="Needs you">
      <div className="top">
        <h2>Needs you</h2>
        {needs && needs.length > 0 && <span className="badge bad">{needs.length}</span>}
      </div>
      {!needs && <p className="muted">Loading</p>}
      {needs && needs.length === 0 && <p className="muted">Nothing needs you right now.</p>}
      {needs?.slice(0, 12).map((n) => (
        <Link className="n" key={n.key} href={n.href}>
          <span className={`kind${n.warn ? ' warn' : ''}`}>{n.kind}</span>
          <b>{n.text}</b>
          <span className="go">{n.go}</span>
        </Link>
      ))}
      {needs && needs.length > 12 && <p className="muted small">{needs.length - 12} more on Today.</p>}
    </aside>
  );
}
