'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { copyLastWeekAll, prepareWeek, rosterBoard, sendRosterAll, type Hotel, type RosterBoardRow } from '@workforce/api';
import { WEEKDAY_SHORT, addDays, dubaiToday, isoWeekday, rangeText, weekStart } from '@workforce/validation';
import { ask } from '@/components/ask';
import { HotelPick } from '@/components/hotel-pick';
import { can, useProfile } from '@/components/session';
import { supabase } from '@/lib/supabase';

type Show = 'empty' | 'drafts' | 'all';
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const n = (x: number) => x.toLocaleString('en-US');

/** The week at every hotel: where places are empty, what is not sent yet, and one button to send it all. */
export function RosterBoard({ hotels, week }: { hotels: Hotel[]; week: string }) {
  const p = useProfile();
  const router = useRouter();
  const edit = can(p, 'owner', 'operations');
  const [rows, setRows] = useState<RosterBoardRow[] | null>(null);
  const [show, setShow] = useState<Show | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok?: string; error?: string; skipped?: string[] }>({});
  const today = dubaiToday();
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(week, i)), [week]);
  // On a small window the week is wider than the page: start at today, with the hotel names kept in view.
  const toToday = useCallback((box: HTMLDivElement | null) => {
    const day = box?.querySelector<HTMLElement>('th.today');
    const name = box?.querySelector<HTMLElement>('th');
    if (box && day && name) box.scrollLeft = day.offsetLeft - name.offsetWidth;
  }, []);
  const go = (w: string) => router.push(`/roster?week=${w}`, { scroll: false });

  const load = useCallback(() => rosterBoard(supabase(), week).then(setRows), [week]);
  useEffect(() => {
    setRows(null);
    setMsg({});
    load().catch((e) => setMsg({ error: e.message }));
  }, [load]);

  // Places that can still be filled: today and later.
  const left = useCallback((r: RosterBoardRow) => sum(r.missing.filter((_, i) => days[i]! >= today)), [days, today]);
  const empty = rows?.filter((r) => left(r) > 0) ?? [];
  const drafts = rows?.filter((r) => r.drafts > 0) ?? [];
  const draftCount = sum(drafts.map((r) => r.drafts));
  const planned = !!rows && sum(rows.map((r) => r.drafts + r.sent + r.seen)) > 0;
  const emptyCount = sum(empty.map(left));
  const noDays = rows?.filter((r) => sum(r.needed) + r.drafts + r.sent + r.seen === 0).length ?? 0;
  const view: Show = show ?? (empty.length ? 'empty' : drafts.length ? 'drafts' : 'all');
  const list = [...(view === 'empty' ? empty : view === 'drafts' ? drafts : rows ?? [])].sort((a, b) => left(b) - left(a) || a.hotel_name.localeCompare(b.hotel_name));

  const act = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setMsg({});
    try { await fn(); await load(); } catch (e) { setMsg({ error: e instanceof Error ? e.message : String(e) }); } finally { setBusy(null); }
  };
  const sendAll = async () => {
    if (!(await ask(`Send ${n(draftCount)} shifts to staff, for ${drafts.length === 1 ? '1 hotel' : `${drafts.length} hotels`}?${emptyCount ? ` ${n(emptyCount)} places are still empty; you can fill them after.` : ''}`, 'Send'))) return;
    act('send', async () => {
      const r = await sendRosterAll(supabase(), week);
      setMsg({ ok: `Sent ${n(r.duties)} shifts to ${n(r.people)} staff. Each person gets one alert.` });
    });
  };

  return (
    <>
      <div className="head">
        <div>
          <h1>Roster</h1>
          <p>
            <button className="btn quiet" style={{ minHeight: 36, padding: '0 12px', marginRight: 8 }} aria-label="Week before" onClick={() => go(addDays(week, -7))}>‹</button>
            {rangeText(week, addDays(week, 6))}
            <button className="btn quiet" style={{ minHeight: 36, padding: '0 12px', marginLeft: 8 }} aria-label="Next week" onClick={() => go(addDays(week, 7))}>›</button>
          </p>
        </div>
        {edit && (
          <div className="row">
            {week >= weekStart(today) && <button className={planned ? 'btn plain' : 'btn dark'} disabled={!!busy} title="Copies last week, leaves out people on leave and fills the empty places" onClick={() => act('prepare', async () => {
              const r = await prepareWeek(supabase(), week);
              setMsg({ ok: `The week is ready: ${n(r.drafts)} shifts to send, ${n(r.filled)} of them filled for you. ${r.empty ? `${n(r.empty)} places are still empty.` : 'No place is empty.'} Check it, then send.` });
            })}>{busy === 'prepare' ? 'Preparing…' : 'Prepare this week'}</button>}
            <button className="btn plain" disabled={!!busy} onClick={() => act('copy', async () => {
              const r = await copyLastWeekAll(supabase(), week);
              setMsg({
                ok: r.copied ? `Copied ${n(r.copied)} shifts as drafts. Check the empty places, then send.` : 'Nothing to copy: the days picked for this week already have last week’s shifts.',
                skipped: r.skipped.map((s) => `${s.name}, ${s.hotel}: ${s.reason}`),
              });
            })}>{busy === 'copy' ? 'Copying…' : 'Copy last week'}</button>
            <Link className="btn plain" href="/roster/message">Hotel message</Link>
            <Link className="btn plain" href="/roster/quick">Staff a hotel</Link>
            <Link className="btn plain" href="/roster/auto">Fill empty places</Link>
            <button className="btn primary" disabled={!!busy || draftCount === 0} onClick={sendAll}>
              {busy === 'send' ? 'Sending…' : draftCount ? `Send all (${n(draftCount)})` : 'All sent to staff'}
            </button>
          </div>
        )}
      </div>

      <HotelPick hotels={hotels} value={null} onAll={() => undefined} onChange={(id) => router.push(`/roster?hotel=${id}&week=${week}`)} />

      {msg.error && <p className="error" role="alert">⚠ {msg.error}</p>}
      {msg.ok && <p className="ok" role="status">✓ {msg.ok}</p>}
      {!!msg.skipped?.length && (
        <details className="card" style={{ marginBottom: 20 }}>
          <summary><b className="warn">{msg.skipped.length} {msg.skipped.length === 1 ? 'duty was' : 'duties were'} not copied.</b> See why</summary>
          <ul>{msg.skipped.slice(0, 100).map((s, i) => <li key={i}>{s}</li>)}</ul>
        </details>
      )}

      {edit && noDays > 0 && week >= weekStart(today) && (
        <div className="card notice">
          <div><b>{noDays === 1 ? '1 hotel has' : `${noDays} hotels have`} no days this week yet.</b> Pick the days each hotel needs staff. Shifts are only made for those days.</div>
          <Link className="btn dark" href={`/roster/schedule?week=${week}`}>Pick days</Link>
        </div>
      )}
      {!rows ? (msg.error ? null : <p className="muted">Loading</p>) : (
        <>
          <div className="pickrow" style={{ marginBottom: 16 }}>
            <button className={view === 'empty' ? 'on' : ''} onClick={() => setShow('empty')}>Empty places ({empty.length} {empty.length === 1 ? 'hotel' : 'hotels'})</button>
            <button className={view === 'drafts' ? 'on' : ''} onClick={() => setShow('drafts')}>Not sent ({drafts.length})</button>
            <button className={view === 'all' ? 'on' : ''} onClick={() => setShow('all')}>All hotels ({rows.length})</button>
          </div>
          <div className="card table-card scroll" ref={toToday}>
            <table className="list board">
              <thead>
                <tr>
                  <th>Hotel</th>
                  {days.map((d) => <th key={d} className={`day${d === today ? ' today' : ''}`}>{WEEKDAY_SHORT[isoWeekday(d) - 1]} {Number(d.slice(8))}</th>)}
                  <th className="num">Not sent</th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.hotel_id}>
                    <td><Link href={`/roster?hotel=${r.hotel_id}&week=${week}`}>{r.hotel_name}</Link></td>
                    {days.map((d, i) => {
                      const need = r.needed[i]!;
                      const miss = r.missing[i]!;
                      const past = d < today;
                      if (!need) return <td key={d} className="day muted">–</td>;
                      if (!miss) return <td key={d} className="day"><span className={`cell${past ? ' past' : ''}`} title={`All ${need} places filled`}>✓ {need}</span></td>;
                      return (
                        <td key={d} className="day">
                          <Link className={`cell short${past ? ' past' : ''}`} href={`/roster?hotel=${r.hotel_id}&week=${week}`} title={`${need - miss} of ${need} places filled`}>{miss} empty</Link>
                        </td>
                      );
                    })}
                    <td className="num">{r.drafts || '–'}</td>
                  </tr>
                ))}
                {list.length === 0 && <tr><td colSpan={9} className="muted">{view === 'empty' ? 'Every place is filled from today on.' : 'Everything is sent to staff.'}</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
