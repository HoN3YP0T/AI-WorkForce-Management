'use client';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  FREE_GROUPS, MessageBoard, daysText, giveWhy, hotelReply, jobText, messageContext, messageExamples, notReached, plannedText, shortDay, stillMissing, whatsappLink,
  type FreePerson, type HotelOrder, type SentOrder,
} from '@workforce/api';
import { addDays, type ReadContext } from '@workforce/validation';
import { HotelPick } from '@/components/hotel-pick';
import { Av } from '@/components/person';
import { can, useProfile } from '@/components/session';
import { Field, Select } from '@/components/ui';
import { supabase } from '@/lib/supabase';

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** Paste what a hotel wrote, look at who it found, send. */
export default function HotelMessagePage() {
  const p = useProfile();
  const [ctx, setCtx] = useState<ReadContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { messageContext(supabase()).then(setCtx).catch((e) => setError(e.message)); }, []);
  if (!can(p, 'owner', 'operations')) return <p className="error">Only the owner or operations can give duties.</p>;
  if (error) return <p className="error" role="alert">⚠ {error}</p>;
  return ctx ? <Board ctx={ctx} owner={can(p, 'owner')} /> : <p className="muted">Loading</p>;
}

function Board({ ctx, owner }: { ctx: ReadContext; owner: boolean }) {
  const board = useMemo(() => new MessageBoard(supabase(), ctx, owner), [ctx, owner]);
  const s = useSyncExternalStore(board.subscribe, board.get, board.get);
  const [text, setText] = useState('');
  const [send, setSend] = useState(true);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<SentOrder[] | null>(null);
  const read = (t: string) => { setText(t); board.read(t); };

  if (sent) return <Sent sent={sent} ctx={ctx} now={send} onNext={() => { setSent(null); setText(''); board.clear(); }} />;

  const picked = s.orders.reduce((a, o) => a + (o.hotelId ? o.picked.length : 0), 0);
  const duties = s.orders.reduce((a, o) => a + (o.hotelId ? o.picked.length * o.dates.length : 0), 0);
  const looking = s.orders.some((o) => o.hotelId && !o.people);
  const noHotel = s.orders.filter((o) => !o.hotelId).length;

  return (
    <div style={{ maxWidth: 1120 }}>
      <div className="head">
        <div>
          <p style={{ margin: 0 }}><Link href="/roster">Roster</Link></p>
          <h1>Read a hotel&rsquo;s message</h1>
          <p>Paste what the hotel wrote. You get the best free people, ready to send.</p>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 20 }}>
        <label className="field">Message from the hotel, copied from WhatsApp or email
          <textarea value={text} rows={Math.min(12, Math.max(4, text.split('\n').length + 1))} maxLength={6000} autoFocus placeholder={messageExamples(ctx)[0]?.text} onChange={(e) => setText(e.target.value)}
            onPaste={(e) => { const t = e.currentTarget; setTimeout(() => read(t.value), 0); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && text.trim()) read(text); }} />
        </label>
        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn primary" disabled={!text.trim()} onClick={() => read(text)}>Find the people</button>
          {!text && <span className="row examples"><span className="muted">Try one:</span>{messageExamples(ctx).map((x) => <button key={x.label} className="btn quiet" onClick={() => read(x.text)}>{x.label}</button>)}</span>}
        </div>
      </div>

      {s.read && s.orders.length === 0 && (
        <div className="card">
          <h2>No request for staff in this message</h2>
          <p className="muted">It looks for a number and a job, such as &ldquo;6 waiters&rdquo;. You can also fill it in yourself.</p>
          <button className="btn plain" onClick={() => board.add()}>Fill it in myself</button>
        </div>
      )}

      {s.orders.length > 0 && (
        <div className="stack" aria-live="polite">
          <div className="card giveline" aria-busy={looking}>
            <div>
              <h2>{looking ? 'Looking for the best free people' : `${plural(picked, 'person', 'people')} ready`}</h2>
              <p className={noHotel ? 'warn' : 'muted'}>{noHotel ? `Choose the hotel for ${plural(noHotel, 'request', 'requests')}.` : `For ${plural(s.orders.length, 'request', 'requests')}. Nothing is sent before you press the button.`}</p>
            </div>
            <div>
              <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={send} onChange={(e) => setSend(e.target.checked)} /> Send to staff now</label>
              <button className="btn primary" disabled={busy || looking || duties === 0 || board.needsReason()} onClick={async () => { setBusy(true); try { setSent(await board.send(send)); window.scrollTo({ top: 0 }); } finally { setBusy(false); } }}>
                {busy ? 'Working…' : duties === 0 ? 'Nobody is ticked' : send ? `Send ${plural(duties, 'duty', 'duties')}` : `Save ${plural(duties, 'draft', 'drafts')}`}</button>
            </div>
          </div>
          {s.cancels && <p className="card warn" role="alert" style={{ margin: 0 }}>⚠ This message may be about cancelling staff. Read it again before you send anyone.</p>}
          {s.notes.length > 0 && <p className="card" style={{ margin: 0 }}>The message also mentions <b>{s.notes.join(', ')}</b>. The program cannot check that, so look at it yourself.</p>}
          {s.orders.some((o) => o.people?.some((x) => x.kind === 'limit' && o.picked.includes(x.employee_id))) && (
            <div className="card"><Field label="Somebody you ticked goes over a limit. Write why, it is kept in the change history." value={s.reason} onChange={(e) => board.setReason(e.target.value)} /></div>
          )}
          {s.orders.map((o) => <Order key={o.key} o={o} ctx={ctx} board={board} />)}
          <div><button className="btn plain" onClick={() => board.add()}>Add another request</button></div>
        </div>
      )}
    </div>
  );
}

const FIRST = 4;
function Group({ title, note, rows }: { title: string; note?: string; rows: React.ReactNode[] }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  return (
    <div className="group">
      <h3>{title}</h3>
      {note && <p className="muted small">{note}</p>}
      {all ? rows : rows.slice(0, FIRST)}
      {!all && rows.length > FIRST && <button className="linklike small" onClick={() => setAll(true)}>{`Show ${rows.length - FIRST} more`}</button>}
    </div>
  );
}

function Order({ o, ctx, board }: { o: HotelOrder; ctx: ReadContext; board: MessageBoard }) {
  const [days, setDays] = useState(false);
  const [hotel, setHotel] = useState(false);
  const job = ctx.jobs.find((j) => j.id === o.jobId)?.name ?? null;
  const place = ctx.hotels.find((h) => h.id === o.hotelId);
  const next = Array.from({ length: 14 }, (_, i) => addDays(ctx.today, i));
  const choices = [...new Set([...next, ...o.dates])].sort();
  const people = o.people ?? [];
  // Who was picked first stays on top, so nobody jumps away when a tick is taken off.
  const [first, setFirst] = useState<string[]>([]);
  useEffect(() => { setFirst(o.picked); }, [o.people]); // eslint-disable-line react-hooks/exhaustive-deps
  const top = people.filter((x) => first.includes(x.employee_id)), rest = people.filter((x) => !first.includes(x.employee_id));
  const { missing, movable } = stillMissing(o);
  const row = (x: FreePerson) => (
    <label key={x.employee_id} className="pick">
      <input type="checkbox" checked={o.picked.includes(x.employee_id)} onChange={() => board.toggle(o.key, x.employee_id)} />
      <Av name={x.full_name} />
      <span style={{ flex: 1 }}><b>{x.full_name}</b><span className={`${x.kind !== 'free' || !x.fits ? 'warn' : 'muted'} small`} style={{ display: 'block' }}>{o.jobId ? x.reason : `${x.job}. ${x.reason}`}</span></span>
    </label>
  );

  return (
    <section className="card order" aria-label={`${o.count} ${jobText(job, o.count)}`}>
      <div className="orderhead">
        <div>
          <h2>{o.count} {jobText(job, o.count)}</h2>
          <p className="muted">{place ? `${place.name}. ` : ''}{daysText(o.dates)}, {o.start} to {o.end}</p>
        </div>
        <button className="btn quiet" onClick={() => board.remove(o.key)}>Remove</button>
      </div>
      {o.check.length > 0 && <ul className="checks">{o.check.map((c) => <li key={c}>{c}.</li>)}</ul>}
      <div className="quick">
        <div>
          <div className="form two">
            <Field label="How many" type="number" min={1} max={100} value={o.count} onChange={(e) => { const n = Math.min(100, Math.max(1, Math.round(Number(e.target.value)) || 1)); if (n !== o.count) board.change(o.key, { count: n }); }} />
            <Select label="Job" value={o.jobId ?? ''} options={[...ctx.jobs.map((j) => ({ value: j.id, label: j.name })), { value: '', label: 'Any job' }]} onChange={(e) => board.change(o.key, { jobId: e.target.value || null })} />
            <Field label="Starts" type="time" value={o.start} onChange={(e) => e.target.value && board.change(o.key, { start: e.target.value })} />
            <Field label="Ends" type="time" value={o.end} onChange={(e) => e.target.value && board.change(o.key, { end: e.target.value })} />
          </div>
          <p className="line"><span><b>{o.dates.length === 1 ? 'Day' : 'Days'}</b> {daysText(o.dates)}</span><button className="linklike" aria-expanded={days} onClick={() => setDays(!days)}>{days ? 'Close' : 'Change'}</button></p>
          {days && <div className="pickrow">{choices.map((d) => <button key={d} className={o.dates.includes(d) ? 'on' : ''} aria-pressed={o.dates.includes(d)}
            onClick={() => { const x = o.dates.includes(d) ? o.dates.filter((y) => y !== d) : [...o.dates, d].sort(); if (x.length && x.length <= 14) board.change(o.key, { dates: x }); }}>{shortDay(d, ctx.today)}</button>)}</div>}
          {place && <p className="line"><span><b>Hotel</b> {place.name}</span><button className="linklike" aria-expanded={hotel} onClick={() => setHotel(!hotel)}>{hotel ? 'Close' : 'Change'}</button></p>}
          {(!place || hotel) && <>
            {!place && <p className="warn" style={{ margin: '16px 0 8px' }}>Which hotel wrote this?</p>}
            <HotelPick hotels={ctx.hotels} value={o.hotelId} onChange={(id) => { setHotel(false); board.change(o.key, { hotelId: id }); }} />
          </>}
        </div>
        <div>
          {o.error ? <p className="error">⚠ {o.error}</p> : !place ? <p className="muted">The people show here once you choose the hotel.</p> : !o.people ? <p className="muted">Looking for the best free people</p> : (
            <>
              <p className={missing ? 'warn' : 'ok'} style={{ marginTop: 0 }}>{missing ? `${o.picked.length} of ${o.count} picked. ${rest.length ? '' : 'Nobody else can come then. Try another time or another job.'}` : `✓ ${o.picked.length} of ${o.count} picked`}</p>
              {movable > 0 && <button className="btn quiet" style={{ marginBottom: 12 }} onClick={() => board.fill(o.key)}>{`Move the best ${movable === 1 ? 'one' : movable} here`}</button>}
              {o.planned && <p className="muted small" style={{ marginTop: 0 }}>{plannedText(o, ctx.today)}</p>}
              {top.map(row)}
              {FREE_GROUPS.map((g) => <Group key={g.kind} title={g.title} note={g.note} rows={rest.filter((x) => x.kind === g.kind).map(row)} />)}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function Sent({ sent, ctx, now, onNext }: { sent: SentOrder[]; ctx: ReadContext; now: boolean; onNext: () => void }) {
  const duties = sent.reduce((a, s) => a + (s.result?.duties ?? 0), 0);
  const moved = sent.reduce((a, s) => a + (s.result?.moved ?? 0), 0);
  const hotels = [...new Set(sent.map((s) => s.order.hotelId!))];
  const quiet = notReached(sent.flatMap((x) => (x.result ? [x.result] : [])));
  const failed = sent.flatMap((s) => (s.error ? [`${s.hotel}: ${s.error}`] : (s.result?.people ?? []).filter((x) => x.failed.length).map((x) => `${x.full_name}: ${giveWhy(x)}`)));
  const first = [...sent].sort((a, b) => a.order.dates[0]!.localeCompare(b.order.dates[0]!))[0];
  return (
    <div style={{ maxWidth: 760 }}>
      <div className="head"><div>
        <p style={{ margin: 0 }}><Link href="/roster">Roster</Link></p>
        <h1>{`${plural(duties, 'duty', 'duties')} ${now ? 'sent' : 'saved as drafts'}`}</h1>
        <p>{now ? 'Staff see it in MyWorkforce now. Below is your answer for the hotel.' : 'Send them from the roster when you are ready. Below is your answer for the hotel.'}</p>
      </div></div>
      <div className="stack">
        {quiet && <p className="card warn" style={{ margin: 0 }}>{`⚠ ${quiet}`}</p>}
        {moved > 0 && <p className="card" style={{ margin: 0 }}>{`${plural(moved, 'person was', 'people were')} moved here. ${moved === 1 ? 'The old place is' : 'The old places are'} empty now and ${moved === 1 ? 'shows' : 'show'} on the roster.`}</p>}
        {failed.length > 0 && <div className="card"><h2 className="warn">{`${plural(failed.length, 'thing', 'things')} did not work`}</h2><ul>{failed.map((f) => <li key={f}>{f}</li>)}</ul></div>}
        {hotels.map((id) => { const mine = sent.filter((s) => s.order.hotelId === id); const text = hotelReply(mine); return text ? <Reply key={id} hotel={mine[0]!.hotel} phone={ctx.hotels.find((h) => h.id === id)?.contact_phone} text={text} /> : null; })}
        <div className="row">
          <button className="btn dark" onClick={onNext}>Read another message</button>
          {first && <Link className="btn plain" href={`/roster?hotel=${first.order.hotelId}&week=${first.order.dates[0]}`}>See the roster</Link>}
        </div>
      </div>
    </div>
  );
}

/** The answer for the hotel. It can be changed before it is copied or opened in WhatsApp. */
function Reply({ hotel, phone, text }: { hotel: string; phone?: string | null; text: string }) {
  const [v, setV] = useState(text);
  const [said, setSaid] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  const copy = async () => {
    try { await navigator.clipboard.writeText(v); setSaid('✓ Copied'); } catch {
      box.current?.select();   // a browser that does not allow it: the older way, else the text is at least selected
      setSaid(document.execCommand('copy') ? '✓ Copied' : 'Press Ctrl C to copy it');
    }
  };
  return (
    <div className="card">
      <label className="field"><b className="h">Answer for {hotel}</b><textarea ref={box} value={v} rows={Math.min(18, v.split('\n').length + 1)} onChange={(e) => { setV(e.target.value); setSaid(''); }} /></label>
      <div className="row" style={{ marginTop: 14 }}>
        <button className="btn primary" onClick={() => window.open(whatsappLink(phone, v), '_blank', 'noopener')}>Open in WhatsApp</button>
        <button className="btn plain" onClick={copy}>Copy</button>
        <span className="ok" role="status" style={{ margin: 0 }}>{said}</span>
      </div>
    </div>
  );
}
