'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  SendBoard, dayList, hotelLine, likeBefore, sendCounts, sendLabel, sendRow, sendTotal, sentText, shortDay, wantKey, wantsTotal, whatsappLink,
  type FreePerson, type SendOrder, type SendState,
} from '@workforce/api';
import { addDays, dubaiToday, isoWeekday, longDay } from '@workforce/validation';
import { ask } from '@/components/ask';
import { can, useProfile } from '@/components/session';
import { supabase } from '@/lib/supabase';

const hhmm = (t: string) => t.slice(0, 5);
const people = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'person' : 'people'}`;

// Kept while the office looks at another page, so numbers that are not sent yet are still there.
let kept: { who: string; board: SendBoard } | null = null;

/** The everyday job: pick the hotel, say how many, press send. */
function SendInner() {
  const p = useProfile();
  const params = useSearchParams();
  const [board] = useState(() => { if (kept?.who !== p.id) kept = { who: p.id, board: new SendBoard(supabase()) }; return kept!.board; });
  const s = useSyncExternalStore(board.subscribe, board.get, board.get);
  const [find, setFind] = useState('');
  const today = dubaiToday();
  const wantHotel = params.get('hotel'), wantDate = params.get('date');
  useEffect(() => { board.open({ date: wantDate ?? undefined, ...(wantHotel ? { hotelId: wantHotel } : {}) }); }, [board, wantHotel, wantDate]);
  if (!can(p, 'owner', 'operations')) return <p className="error">Only the owner or operations can send staff.</p>;

  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const list = (s.hotels ?? []).filter((h) => words.every((w) => `${h.name} ${h.short}`.toLowerCase().includes(w)))
    .map((h) => ({ h, ...hotelLine(h, s.date, s.orders[`${h.id}|${s.date}`]) }));
  const groups = [
    { title: 'Staff missing', rows: list.filter((x) => x.tone === 'todo' || x.tone === 'wait') },
    { title: 'All set', rows: list.filter((x) => x.tone === 'ok') },
    { title: 'Nobody goes there', rows: list.filter((x) => x.tone === 'none') },
  ].filter((g) => g.rows.length);
  const pick = (id: string) => { setFind(''); board.open({ hotelId: id }); };
  const waiting = board.waiting().filter((o) => sendLabel(o));
  const missing = groups[0]?.title === 'Staff missing' ? groups[0].rows.filter((x) => x.tone === 'todo').length : 0;

  return (
    <>
      <div className="head sendhead">
        <div><h1>Send staff</h1><p>Pick the hotel, say how many, press send.</p></div>
        <Link className="btn plain" href="/roster/message">Paste a hotel&rsquo;s message</Link>
      </div>
      <div className="pickrow days" role="group" aria-label="Day">
        {Array.from({ length: 8 }, (_, i) => addDays(today, i)).map((d) => <button key={d} className={d === s.date ? 'on' : ''} aria-pressed={d === s.date} onClick={() => board.open({ date: d })}>{shortDay(d, today)}{d <= addDays(today, 1) && <span className="muted"> {Number(d.slice(8))}</span>}</button>)}
        <input type="date" aria-label="Another day" min={today} max={addDays(today, 180)} value={s.date} onChange={(e) => e.target.value && board.open({ date: e.target.value })} />
      </div>
      {s.error && <p className="error" role="alert">⚠ {s.error}</p>}

      <div className={`sendgrid${s.hotelId ? ' chosen' : ''}`}>
        <section className="card hotels" aria-label="Hotels">
          <input type="search" autoFocus={!wantHotel} aria-label="Find a hotel" placeholder="Find a hotel" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && list[0]) pick(groups[0]!.rows[0]!.h.id); }} />
          {!s.hotels && !s.error && <p className="muted">Loading</p>}
          <div className="scroller">
            {groups.map((g) => (
              <div key={g.title}>
                <h3>{g.title} <span className="muted">{g.rows.length}</span></h3>
                {g.rows.map((x) => (
                  <button key={x.h.id} className={x.h.id === s.hotelId ? 'on' : ''} aria-pressed={x.h.id === s.hotelId} onClick={() => pick(x.h.id)}>
                    <b>{x.h.short}</b><span className={x.tone}>{x.text}</span>
                  </button>
                ))}
              </div>
            ))}
            {s.hotels && !list.length && <p className="muted">No hotel with that name.</p>}
          </div>
          {!words.length && missing > 1 && <Link className="btn quiet" href={`/roster/auto?from=${s.date}&days=1`}>Fill all {missing} hotels at once</Link>}
        </section>
        <Panel key={`${s.hotelId}${s.date}`} s={s} board={board} waiting={waiting} onPick={pick} />
      </div>
    </>
  );
}

function Panel({ s, board, waiting, onPick }: { s: SendState; board: SendBoard; waiting: SendOrder[]; onPick: (id: string) => void }) {
  const o = board.now(), h = board.hotel();
  const [change, setChange] = useState<{ key: string; name: string; employee_id: string; duty_id?: string } | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const ready = !!o?.going;
  useEffect(() => { if (ready) first.current?.focus({ preventScroll: true }); }, [ready]);
  if (!h || !o) return <section className="card sendto empty"><p>{s.hotelId ? 'Loading' : 'Pick a hotel on the left.'}</p></section>;

  const shifts = board.shiftsOf(h.id), closed = board.began(s.shiftId), today = dubaiToday();
  const c = sendCounts(o), label = sendLabel(o), i = isoWeekday(s.date) - 1, like = s.date > today ? likeBefore(h, i) : null;
  const inShift = (id: string) => s.jobs.reduce((a, j) => a + (o.wants[wantKey(j.id, id)] ?? 0), 0);
  const others = (o.going ?? []).filter((g) => !g.key && !o.off.includes(g.duty_id));
  const send = async (numbersOnly: boolean, all = false) => {
    const cut = (all ? waiting : [o]).reduce((a, x) => a + sendCounts(x).cancel, 0);
    if (cut && !(await ask(`Cancel ${cut} ${cut === 1 ? 'duty' : 'duties'}? ${cut === 1 ? 'That person gets' : 'Those people get'} an alert not to come.`, cut === 1 ? 'Cancel and tell them' : `Cancel and tell all ${cut}`))) return;
    await board.send({ numbersOnly, all });
  };
  const next = (s.hotels ?? []).find((x) => x.id !== h.id && hotelLine(x, s.date, s.orders[`${x.id}|${s.date}`]).tone === 'todo');

  return (
    <section className="card sendto" aria-label={h.name} aria-busy={!o.going || s.sending}>
      <div className="top">
        <div><h2>{h.name}</h2><p className="muted">{longDay(s.date)}</p></div>
        <div className="pickrow" role="group" aria-label="Shift">
          {shifts.map((x) => <button key={x.id} className={x.id === s.shiftId ? 'on' : ''} aria-pressed={x.id === s.shiftId} onClick={() => { setChange(null); board.setShift(x.id); }}>{x.name} <span className="muted">{hhmm(x.start_time)} to {hhmm(x.end_time)}</span>{inShift(x.id) > 0 && <em>{inShift(x.id)}</em>}</button>)}
        </div>
      </div>
      {o.sent && <Sent s={s} o={o} board={board} next={next} onPick={onPick} />}
      {closed && <p className="muted">This shift has already started. Change its people on the <Link href={`/roster?hotel=${h.id}&week=${s.date}`}>roster</Link>.</p>}
      <ul>
        {s.jobs.map((j, at) => {
          const key = wantKey(j.id, s.shiftId), r = sendRow(o, key), gone = (o.going ?? []).filter((g) => g.key === key && o.off.includes(g.duty_id));
          return (
            <li key={j.id} className={r.want || gone.length ? 'on' : ''}>
              <span className="job">{j.name}</span>
              <span className="count">
                <button type="button" aria-label={`One less ${j.name}`} disabled={!r.want || closed || !o.going} onClick={() => board.setCount(j.id, r.want - 1)}>−</button>
                <input ref={at === 0 ? first : undefined} type="number" inputMode="numeric" min={0} max={200} aria-label={`${j.name}, how many`} disabled={closed || !o.going} value={r.want || ''} placeholder="0" onFocus={(e) => e.target.select()}
                  onChange={(e) => board.setCount(j.id, Number(e.target.value))}
                  onKeyDown={(e) => { if (e.key === 'Enter') { const all = [...e.currentTarget.closest('ul')!.querySelectorAll('input[type=number]')] as HTMLInputElement[]; (all[all.indexOf(e.currentTarget) + 1] ?? document.querySelector<HTMLElement>('.sendto .btn.primary'))?.focus(); } }} />
                <button type="button" aria-label={`One more ${j.name}`} disabled={closed || !o.going} onClick={() => board.setCount(j.id, r.want + 1)}>+</button>
              </span>
              <span className="names">
                {r.stay.map((g) => <button key={g.duty_id} type="button" className={g.status === 'draft' ? 'new' : 'told'} disabled={closed} title={g.status === 'draft' ? 'Not sent yet. Press to choose somebody else' : `${g.status === 'seen' ? 'Has confirmed' : 'Has been told'}. Press to choose somebody else`} onClick={() => setChange({ key, name: g.full_name, employee_id: g.employee_id, duty_id: g.duty_id })}>{g.status !== 'draft' && <span aria-label="told">✓ </span>}{g.full_name}</button>)}
                {r.picked.map((x) => <button key={x.employee_id} type="button" className="new" title={`${x.reason}. Press to choose somebody else`} onClick={() => setChange({ key, name: x.full_name, employee_id: x.employee_id })}>{x.full_name}</button>)}
                {gone.map((g) => <s key={g.duty_id} title="Gets an alert not to come">{g.full_name}</s>)}
                {r.looking ? <span className="muted">Finding {people(r.missing)}</span> : r.missing > 0 && !closed && (
                  <span className="warn">{r.missing} missing, nobody else is free. {r.movable.length > 0 && <button type="button" className="linklike" onClick={() => board.moveHere(key)}>Move {Math.min(r.missing, r.movable.length)} from another hotel</button>}</span>
                )}
              </span>
              {change?.key === key && <Choose board={board} at={change} onDone={() => setChange(null)} />}
            </li>
          );
        })}
      </ul>
      {others.length > 0 && <p className="muted small">Also going, at other times: {others.map((g) => g.full_name).join(', ')}</p>}
      <div className="row foot">
        <span>
          {o.touched && c.send > 0 && <button type="button" className="linklike" disabled={s.sending} onClick={() => send(true)}>Only save the numbers</button>}
          {like && !sendTotal(o) && !o.off.length ? <button type="button" className="linklike" onClick={() => board.like()}>Same as {like.name} ({people(wantsTotal(like.wants))})</button>
            : (o.going?.length ?? 0) > o.off.length && !closed ? <button type="button" className="linklike" onClick={() => board.nobody()}>Nobody needed this day</button> : null}
        </span>
        {waiting.length > 1 && <button type="button" className="btn plain" disabled={s.sending || waiting.some((x) => sendCounts(x).looking)} onClick={() => send(false, true)}>Send all {waiting.length} hotels</button>}
        <button type="button" className="btn primary" disabled={s.sending || c.looking || !label} onClick={() => send(false)}>{s.sending ? 'Sending…' : c.looking ? 'Finding people…' : label ?? (sendTotal(o) ? '✓ Everybody is told' : 'Send')}</button>
      </div>
    </section>
  );
}

/** The free people for one place, best first. */
function Choose({ board, at, onDone }: { board: SendBoard; at: { key: string; name: string; employee_id: string; duty_id?: string }; onDone: () => void }) {
  const [list, setList] = useState<FreePerson[] | null>(null);
  const [find, setFind] = useState('');
  useEffect(() => { let on = true; setList(null); board.choices(at.key).then((x) => on && setList(x)).catch(() => on && setList([])); return () => { on = false; }; }, [board, at.key, at.employee_id]);
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (list ?? []).filter((p) => p.kind === 'free' || p.kind === 'move').filter((p) => words.every((w) => `${p.full_name} ${p.staff_no}`.toLowerCase().includes(w))).slice(0, 8);
  return (
    <div className="choose">
      <div className="row"><b>Who goes instead of {at.name}?</b><input type="search" autoFocus aria-label="Find a person" placeholder="Find a person" value={find} onChange={(e) => setFind(e.target.value)} /><button type="button" className="btn quiet" onClick={onDone}>Close</button></div>
      {!list ? <p className="muted">Finding free people</p> : !shown.length ? <p className="muted">Nobody else is free then.</p> : (
        <div className="cards">{shown.map((p) => <button key={p.employee_id} type="button" onClick={() => { board.swap(at.key, at, p); onDone(); }}><b>{p.full_name}</b><span className={p.kind === 'move' ? 'warn' : 'muted'}>{p.reason}</span></button>)}</div>
      )}
    </div>
  );
}

function Sent({ s, o, board, next, onPick }: { s: SendState; o: SendOrder; board: SendBoard; next?: { id: string; short: string }; onPick: (id: string) => void }) {
  const [said, setSaid] = useState('');
  const text = dayList(s, o), phone = s.contacts.find((x) => x.id === o.hotelId)?.contact_phone;
  const days = [1, 2, 3].map((i) => addDays(o.date, i));
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setSaid('✓ Copied'); } catch {
      const t = Object.assign(document.createElement('textarea'), { value: text });
      document.body.append(t); t.select(); setSaid(document.execCommand('copy') ? '✓ Copied' : 'Copying is not allowed here'); t.remove();
    }
  };
  return (
    <div className="senddone" role="status">
      <p className="ok">✓ {sentText(o.sent!)}</p>
      {o.sent!.failed.map((f) => <p key={f} className="warn">{f}</p>)}
      {o.sent!.quiet && <p className="warn">⚠ {o.sent!.quiet}</p>}
      <div className="row">
        {text && <><button type="button" className="btn plain" onClick={() => window.open(whatsappLink(phone, text), '_blank', 'noopener')}>WhatsApp the names to the hotel</button><button type="button" className="btn plain" onClick={copy}>{said || 'Copy the names'}</button></>}
        {next && <button type="button" className="btn dark" onClick={() => onPick(next.id)}>Next: {next.short}</button>}
      </div>
      {sendTotal(o) > 0 && <div className="row"><span className="muted">Same team also on</span><span className="pickrow">{days.map((d) => <button key={d} type="button" onClick={() => board.same(d)}>{shortDay(d, dubaiToday())}</button>)}</span></div>}
    </div>
  );
}

export default function SendPage() {
  return <Suspense fallback={<p className="muted">Loading</p>}><SendInner /></Suspense>;
}
