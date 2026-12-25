'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Fragment, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { autoFillApply, autoFillPlan, listHotels, offerOpenPlaces, type FillItem, type FillPlan, type Hotel } from '@workforce/api';
import { addDays, dubaiTime, dubaiToday, longDay, rangeText, weekStart } from '@workforce/validation';
import { can, useProfile } from '@/components/session';
import { supabase } from '@/lib/supabase';

const SPANS = [{ days: 1, label: 'Today' }, { days: 2, label: 'Today and tomorrow' }, { days: 7, label: 'Next 7 days' }, { days: 14, label: 'Next 14 days' }];
const key = (x: FillItem) => `${x.post_id}|${x.work_date}|${x.employee_id}`;
const people = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'person' : 'people'}`;
type Result = { done: number; people: number; sent: boolean; failed: { employee_id: string; name: string; date: string; reason: string }[] };

/** Fill every empty place in one go: the system proposes, the office looks it over, takes people out, and sends. */
function AutoInner() {
  const p = useProfile();
  const params = useSearchParams();
  const [from] = useState(params.get('from') ?? dubaiToday());
  const [days, setDays] = useState(Number(params.get('days')) || 7);
  const [hotelId, setHotelId] = useState(params.get('hotel') ?? '');
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [plan, setPlan] = useState<FillPlan | null>(null);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<'send' | 'draft' | 'offer' | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [at, setAt] = useState(0); // how many of a long list are done
  const [msg, setMsg] = useState<{ error?: string; ok?: string }>({});
  const to = addDays(from, days - 1);
  // Opened from the weekly schedule: the rest of that week, which is not one of the usual choices.
  const [week] = useState(days);
  const spans = [...(from !== dubaiToday() || !SPANS.some((s) => s.days === week) ? [{ days: week, label: week === 1 ? longDay(from) : rangeText(from, addDays(from, week - 1)) }] : []), ...(from === dubaiToday() ? SPANS : [])];

  useEffect(() => { listHotels(supabase(), { activeOnly: true }).then(setHotels).catch(() => {}); }, []);
  const load = useCallback(async () => {
    setPlan(null); setOff(new Set());
    const next = await autoFillPlan(supabase(), from, to, hotelId || undefined);
    setPlan(next);
  }, [from, to, hotelId]);
  useEffect(() => { setResult(null); setMsg({}); load().catch((e) => setMsg({ error: e.message })); }, [load]);

  const groups = useMemo(() => {
    const by = new Map<string, { id: string; name: string; items: FillItem[]; left: number }>();
    const at = (id: string, name: string) => { if (!by.has(id)) by.set(id, { id, name, items: [], left: 0 }); return by.get(id)!; };
    plan?.items.forEach((x) => at(x.hotel_id, x.hotel_short).items.push(x));
    plan?.left.forEach((x) => { at(x.hotel_id, x.hotel_short).left += x.missing; });
    return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [plan]);
  const chosen = useMemo(() => plan?.items.filter((x) => !off.has(key(x))) ?? [], [plan, off]);
  const chosenPeople = useMemo(() => new Set(chosen.map((x) => x.employee_id)).size, [chosen]);
  const left = plan ? plan.places - plan.filled : 0;

  if (!can(p, 'owner', 'operations')) return <p className="error">Only the owner or operations can fill places.</p>;

  const toggle = (items: FillItem[], on: boolean) => setOff((o) => { const n = new Set(o); items.forEach((x) => (on ? n.delete(key(x)) : n.add(key(x)))); return n; });
  const apply = async (send: boolean) => {
    setBusy(send ? 'send' : 'draft'); setMsg({}); setAt(0);
    try { const r = await autoFillApply(supabase(), chosen, send, setAt); await load(); setResult({ ...r, sent: send }); window.scrollTo({ top: 0 }); }
    catch (e) { await load().catch(() => {}); setMsg({ error: e instanceof Error ? e.message : String(e) }); }
    setBusy(null);
  };
  const offer = async () => {
    setBusy('offer'); setMsg({});
    try { const n = await offerOpenPlaces(supabase(), from, to, hotelId || undefined); setMsg({ ok: n ? `${people(n)} with the right job were told about the open shifts.` : 'Nobody with the right job is free for these shifts.' }); }
    catch (e) { setMsg({ error: e instanceof Error ? e.message : String(e) }); }
    setBusy(null);
  };

  return (
    <>
      <div className="head">
        <div><p style={{ margin: 0 }}><Link href="/roster">Roster</Link> · <Link href={`/roster/schedule?week=${weekStart(from)}`}>Weekly schedule</Link></p><h1>Fill all empty places</h1><p>{days === 1 ? longDay(from) : rangeText(from, to)}. You check it, nothing is sent before you say so.</p></div>
      </div>
      <div className="fillbar">
        <span className="pickrow">{spans.map((s) => <button key={s.days} className={days === s.days ? 'on' : ''} disabled={!!busy} onClick={() => setDays(s.days)}>{s.label}</button>)}</span>
        <select aria-label="Hotel" value={hotelId} disabled={!!busy} onChange={(e) => setHotelId(e.target.value)}>
          <option value="">All hotels</option>
          {hotels.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
        </select>
      </div>
      {msg.error && <p className="error" role="alert">{msg.error}</p>}
      {msg.ok && <p className="ok" role="status">✓ {msg.ok}</p>}
      {result && (
        <section className="card done">
          <h2>✓ {result.done.toLocaleString('en-US')} {result.done === 1 ? 'place' : 'places'} filled with {people(result.people)}</h2>
          <p className="muted">{result.sent ? 'Everyone got one alert with their new duties.' : 'Saved as drafts. Staff see nothing until you send the roster.'} <Link href={`/roster?week=${weekStart(from)}`}>Open the roster</Link></p>
          {result.failed.length > 0 && <ul>{result.failed.slice(0, 10).map((f) => <li key={f.employee_id + f.date} className="warn">{f.name}, {longDay(f.date)}: {f.reason}</li>)}</ul>}
        </section>
      )}
      {!plan ? !msg.error && <section className="fillhero"><div><b>Finding the best people</b><p>Checking jobs, papers, leave, rest and weekly hours for everyone.</p></div></section> : plan.places === 0 ? (
        !result && <section className="card"><p className="allgood" style={{ padding: 0 }}>✓ Every place is filled for these days.</p></section>
      ) : (
        <>
          <section className="fillhero">
            <div>
              <b><em>{chosen.length.toLocaleString('en-US')}</em> of {plan.places.toLocaleString('en-US')} empty places</b>
              <p>{chosen.length ? `${people(chosenPeople)}, each with the right job, valid papers, 10 hours of rest and within the weekly hours.` : 'Nobody is chosen.'}</p>
              <span className="meter" aria-hidden><i style={{ width: `${(chosen.length / plan.places) * 100}%` }} /></span>
            </div>
            <div className="acts">
              <button className="btn primary" disabled={!chosen.length || !!busy} onClick={() => apply(true)}>{busy === 'send' ? (at ? `Sending, ${at.toLocaleString('en-US')} of ${chosen.length.toLocaleString('en-US')}` : 'Sending…') : `Fill and send to ${people(chosenPeople)}`}</button>
              <button className="btn ghost" disabled={!chosen.length || !!busy} onClick={() => apply(false)}>{busy === 'draft' ? (at ? `Saving, ${at.toLocaleString('en-US')} of ${chosen.length.toLocaleString('en-US')}` : 'Saving…') : 'Save as drafts'}</button>
            </div>
          </section>
          {left > 0 && (
            <section className="card slim" style={{ marginBottom: 20 }}>
              <div><b>{left} {left === 1 ? 'place has' : 'places have'} nobody free</b><span className="muted">Offer them as extra shifts. Staff with the right job can ask for one in their app.</span></div>
              <button className="btn dark" disabled={!!busy} onClick={offer}>{busy === 'offer' ? 'Telling staff…' : 'Offer as extra shifts'}</button>
            </section>
          )}
          <section className="card table-card">
            <div className="scroll"><table className="list tight fillplan">
              <thead><tr><th style={{ width: 52 }}><input type="checkbox" aria-label="All hotels" checked={off.size === 0} onChange={(e) => toggle(plan.items, e.target.checked)} /></th><th>Hotel</th><th>Places filled</th><th>Nobody free</th><th /></tr></thead>
              <tbody>
                {groups.map((g) => {
                  const on = g.items.filter((x) => !off.has(key(x))).length;
                  return (
                    <Fragment key={g.id}>
                      <tr>
                        <td>{g.items.length > 0 && <input type="checkbox" aria-label={g.name} checked={on > 0} onChange={(e) => toggle(g.items, e.target.checked)} />}</td>
                        <td><b>{g.name}</b></td>
                        <td>{on} of {g.items.length + g.left}</td>
                        <td>{g.left ? <span className="warn">{g.left}</span> : <span className="muted">None</span>}</td>
                        <td style={{ textAlign: 'right' }}><button className="btn quiet" aria-expanded={open === g.id} onClick={() => setOpen(open === g.id ? null : g.id)}>{open === g.id ? 'Close' : 'See people'}</button></td>
                      </tr>
                      {open === g.id && (
                        <tr className="inside"><td colSpan={5}>
                          {[...new Set(g.items.map((x) => x.work_date))].map((d) => (
                            <div key={d}>
                              <h3>{longDay(d)}</h3>
                              <ul className="fillpeople">
                                {g.items.filter((x) => x.work_date === d).map((x) => (
                                  <li key={key(x)}><label>
                                    <input type="checkbox" checked={!off.has(key(x))} onChange={(e) => toggle([x], e.target.checked)} />
                                    <span><b>{x.full_name}</b><span className="muted">{x.job_role}, {dubaiTime(x.starts_at)} to {dubaiTime(x.ends_at)}. {x.times_at_hotel ? `${x.times_at_hotel} shifts here before` : 'First time here'}, {Math.round(x.week_minutes / 60)} h that week</span></span>
                                  </label></li>
                                ))}
                              </ul>
                            </div>
                          ))}
                          {plan.left.filter((x) => x.hotel_id === g.id).map((x) => <p key={x.post_id + x.work_date} className="warn" style={{ margin: '6px 0' }}>{longDay(x.work_date)}, {dubaiTime(x.starts_at)}: {x.missing} {x.job_role.toLowerCase()} short, nobody free</p>)}
                        </td></tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table></div>
          </section>
        </>
      )}
    </>
  );
}

export default function AutoFillPage() {
  return <Suspense fallback={<p className="muted">Loading</p>}><AutoInner /></Suspense>;
}
