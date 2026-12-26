'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState, useSyncExternalStore } from 'react';
import {
  SendBoard, chosenLines, dayList, hotelGroups, sameTeamText, sendCount, sendCounts, sendLabel, sendRows, sendTotal, sentText, shortDay, wantKey, whatsappLink,
  type SendOrder, type SendState,
} from '@workforce/api';
import { addDays, dubaiToday, longDay } from '@workforce/validation';
import { ask } from '@/components/ask';
import { Av } from '@/components/person';
import { can, useProfile } from '@/components/session';
import { supabase } from '@/lib/supabase';

const hhmm = (t: string) => t.slice(0, 5);

// Kept while the office looks at another page, so who was ticked and not sent yet is still there.
let kept: { who: string; board: SendBoard } | null = null;

/** The everyday job: the hotel, the shift, the people, send. */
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

  const groups = hotelGroups(s, find);
  const pick = (id: string) => { setFind(''); board.open({ hotelId: id }); };
  const waiting = board.waiting().filter((o) => sendLabel(o));

  return (
    <>
      <div className="head sendhead">
        <div><h1>Send staff</h1><p>Hotel, shift, people. Nothing is planned until you send.</p></div>
        <Link className="btn plain" href="/roster/message">Paste a hotel&rsquo;s message</Link>
      </div>
      <div className="pickrow days" role="group" aria-label="Day">
        {Array.from({ length: 8 }, (_, i) => addDays(today, i)).map((d) => <button key={d} className={d === s.date ? 'on' : ''} aria-pressed={d === s.date} onClick={() => board.open({ date: d })}>{shortDay(d, today)}{d <= addDays(today, 1) && <span className="muted"> {Number(d.slice(8))}</span>}</button>)}
        <input type="date" aria-label="Another day" min={today} max={addDays(today, 180)} value={s.date} onChange={(e) => e.target.value && board.open({ date: e.target.value })} />
      </div>
      {s.error && <p className="error" role="alert">⚠ {s.error}</p>}

      <div className={`sendgrid${s.hotelId ? ' chosen' : ''}`}>
        <section className="card hotels" aria-label="Hotels">
          <h2 className="step"><i>1</i>Hotel</h2>
          <input type="search" autoFocus={!wantHotel} aria-label="Find a hotel" placeholder="Find a hotel" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && groups[0]) pick(groups[0].rows[0]!.h.id); }} />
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
            {s.hotels && !groups.length && <p className="muted">No hotel with that name.</p>}
          </div>
        </section>
        <Panel key={`${s.hotelId}${s.date}`} s={s} board={board} waiting={waiting} />
      </div>
    </>
  );
}

const SHOWN = 60;

function Panel({ s, board, waiting }: { s: SendState; board: SendBoard; waiting: SendOrder[] }) {
  const o = board.now(), h = board.hotel();
  const [find, setFind] = useState('');
  const [busy, setBusy] = useState(false); // also show who is not free
  const [more, setMore] = useState(false);
  if (!h || !o) return <section className="card sendto empty"><p>{s.hotelId ? 'Loading' : 'Pick a hotel on the left.'}</p></section>;

  const shifts = board.shiftsOf(h.id), closed = board.began(s.shiftId), c = sendCounts(o), label = sendLabel(o), words = !!find.trim();
  const inShift = (id: string) => s.jobs.reduce((a, j) => a + sendCount(o, wantKey(j.id, id)), 0);
  const others = (o.going ?? []).filter((g) => !g.key && !o.off.includes(g.duty_id));
  const rows = sendRows(s, o, find), open = rows.filter((r) => words || busy || !s.jobId || r.on || r.duty_id || r.kind === 'free'), hidden = rows.length - open.length;
  const list = more ? open : open.slice(0, SHOWN);
  const fresh = () => { setMore(false); setBusy(false); setFind(''); };
  const send = async (all = false) => {
    const cut = (all ? waiting : [o]).reduce((a, x) => a + sendCounts(x).cancel, 0);
    if (cut && !(await ask(`Cancel ${cut} ${cut === 1 ? 'duty' : 'duties'}? ${cut === 1 ? 'That person gets' : 'Those people get'} an alert not to come.`, cut === 1 ? 'Cancel and tell them' : `Cancel and tell all ${cut}`))) return;
    fresh();
    await board.send({ all });
  };

  return (
    <section className="card sendto" aria-label={h.name} aria-busy={!o.going || s.sending}>
      <div className="top"><h2>{h.name}</h2><p className="muted">{longDay(s.date)}</p></div>
      {o.sent && <Sent s={s} o={o} board={board} />}
      <h2 className="step"><i>2</i>Shift</h2>
      <div className="pickrow shifts" role="group" aria-label="Shift">
        {shifts.map((x) => <button key={x.id} className={x.id === s.shiftId ? 'on' : ''} aria-pressed={x.id === s.shiftId} onClick={() => { fresh(); board.setShift(x.id); }}>{x.name} <span className="muted">{hhmm(x.start_time)} to {hhmm(x.end_time)}</span>{inShift(x.id) > 0 && <em>{inShift(x.id)}</em>}</button>)}
      </div>
      <div className="stephead"><h2 className="step"><i>3</i>People</h2><span className="muted">Tick who goes.</span>
        {o.before && !sendTotal(o) && !o.off.length && <button type="button" className="linklike" disabled={s.copying} onClick={() => board.sameTeam(o.before!.date, o.date)}>{s.copying ? 'Checking who can go…' : sameTeamText(o)}</button>}</div>
      {closed && <p className="muted">This shift has already started. Change its people on the <Link href={`/roster?hotel=${h.id}&week=${s.date}`}>roster</Link>.</p>}
      <div className="pickrow jobs" role="group" aria-label="Job">
        {s.jobs.map((j) => { const n = sendCount(o, wantKey(j.id, s.shiftId)); return <button key={j.id} className={j.id === s.jobId && !words ? 'on' : ''} aria-pressed={j.id === s.jobId} onClick={() => { fresh(); board.setJob(j.id); }}>{j.name}{n > 0 && <em>{n}</em>}</button>; })}
        <button className={!s.jobId && !words ? 'on' : ''} aria-pressed={!s.jobId} onClick={() => { fresh(); board.setJob(null); }}>Chosen{inShift(s.shiftId) > 0 && <em>{inShift(s.shiftId)}</em>}</button>
      </div>
      {!closed && <input type="search" className="findperson" aria-label="Find a person" placeholder="Find a person by name or staff number" value={find} onChange={(e) => { setFind(e.target.value); setMore(false); }}
        onKeyDown={(e) => { const r = open.find((x) => !x.on && !x.fixed); if (e.key === 'Enter' && words && r) { void board.tick(r); setFind(''); } }} />}
      {o.note && <p className="warn">{o.note}</p>}
      <ul className="people">
        {list.map((r) => (
          <li key={`${r.key}${r.id}`}>
            <button type="button" role="checkbox" aria-checked={r.on} disabled={r.fixed} className={r.on ? 'on' : ''} onClick={() => board.tick(r)}>
              <i aria-hidden>{r.on ? '✓' : ''}</i><Av name={r.name} size={38} />
              <span><b>{r.name}</b><span className={r.warn ? 'warn' : 'muted'}>{(words || !s.jobId) && `${r.job}. `}{r.reason}{r.kind === 'move' && !r.on && '. Tick to move'}</span></span>
            </button>
          </li>
        ))}
      </ul>
      {!list.length && <p className="muted none">{board.loading() && !closed ? 'Loading the staff' : words ? 'Nobody with that name.' : s.jobId ? 'Nobody with this job is free then.' : 'Nobody is chosen for this shift yet. Pick a job and tick who goes.'}</p>}
      <div className="row">
        {open.length > list.length && <button type="button" className="btn quiet" onClick={() => setMore(true)}>Show {open.length - list.length} more</button>}
        {s.jobId && !words && !busy && hidden > 0 && <button type="button" className="btn quiet" onClick={() => setBusy(true)}>Show {hidden} who {hidden === 1 ? 'is' : 'are'} not free</button>}
      </div>
      {others.length > 0 && <p className="muted small">Also going, at other times: {others.map((g) => g.full_name).join(', ')}</p>}
      <div className="row foot">
        <span>
          {chosenLines(s, o).map((x) => <b key={x}>{x}</b>)}
          {!c.send && !closed && (o.going?.length ?? 0) > o.off.length && <button type="button" className="linklike" onClick={() => board.nobody()}>Take everybody off this day</button>}
        </span>
        {waiting.length > 1 && <button type="button" className="btn plain" disabled={s.sending} onClick={() => send(true)}>Send all {waiting.length} hotels</button>}
        <button type="button" className="btn primary" disabled={s.sending || !label} onClick={() => send()}>{s.sending ? 'Sending…' : label ?? (sendTotal(o) ? '✓ Everybody is told' : 'Send')}</button>
      </div>
    </section>
  );
}

function Sent({ s, o, board }: { s: SendState; o: SendOrder; board: SendBoard }) {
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
      </div>
      {sendTotal(o) > 0 && <div className="row"><span className="muted">Same team also on</span><span className="pickrow">{days.map((d) => <button key={d} type="button" onClick={() => board.sameTeam(o.date, d)}>{shortDay(d, dubaiToday())}</button>)}</span></div>}
    </div>
  );
}

export default function SendPage() {
  return <Suspense fallback={<p className="muted">Loading</p>}><SendInner /></Suspense>;
}
