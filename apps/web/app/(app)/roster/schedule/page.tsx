'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Fragment, Suspense, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  ScheduleBoard, dayEmpty, dayGiven, dayLeftOver, dayNeed, dayOn, dayShort, dayText, lineOver, listJobRoles, listShifts, weekOn,
  type JobRole, type ScheduleHotel, type ScheduleLine, type ShiftTemplate,
} from '@workforce/api';
import { WEEKDAY_SHORT, addDays, dubaiToday, longDay, rangeText, weekStart } from '@workforce/validation';
import { ask } from '@/components/ask';
import { can, useProfile } from '@/components/session';
import { supabase } from '@/lib/supabase';

const DAYS = [0, 1, 2, 3, 4, 5, 6];
const n = (x: number) => x.toLocaleString('en-US');
const people = (x: number) => `${n(x)} ${x === 1 ? 'person' : 'people'}`;
type Show = 'all' | 'on' | 'off';

/** The weekly schedule: tick the days each hotel needs staff. Every week can be different. */
function ScheduleInner() {
  const p = useProfile();
  const router = useRouter();
  const params = useSearchParams();
  const edit = can(p, 'owner', 'operations');
  const week = weekStart(params.get('week') ?? dubaiToday());
  const [board] = useState(() => new ScheduleBoard(supabase(), week));
  const s = useSyncExternalStore(board.subscribe, board.get, board.get);
  const [jobs, setJobs] = useState<JobRole[]>([]);
  const [shifts, setShifts] = useState<ShiftTemplate[]>([]);
  const [open, setOpen] = useState<string | null>(params.get('hotel'));
  const [addOn, setAddOn] = useState<number | null>(null);
  const [search, setSearch] = useState(''); // one hotel by name
  const [show, setShow] = useState<Show>('all');
  const [list, setList] = useState<Set<string> | null>(null);
  const [copying, setCopying] = useState(false);
  const today = dubaiToday();
  const thisWeek = weekStart(today);

  useEffect(() => { board.open(week); }, [board, week]);
  useEffect(() => { Promise.all([listJobRoles(supabase()), listShifts(supabase())]).then(([j, sh]) => { setJobs(j); setShifts(sh); }).catch(() => {}); }, []);
  // A hotel opened from another page is in view at once.
  const loaded = !!s.hotels;
  useEffect(() => { if (loaded && params.get('hotel')) document.getElementById(`h-${params.get('hotel')}`)?.scrollIntoView({ block: 'center' }); }, [loaded, params]);

  const go = (w: string) => { setShow('all'); setList(null); router.replace(`/roster/schedule?week=${w}`, { scroll: false }); };
  // The filter keeps its hotels while days are ticked, so a row never jumps away under the mouse.
  const filter = (to: Show) => { setShow(to); setList(to === 'all' ? null : new Set((s.hotels ?? []).filter((h) => weekOn(h) === (to === 'on')).map((h) => h.id))); };
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const hotels = (s.hotels ?? []).filter((h) => (!list || list.has(h.id)) && words.every((w) => `${h.name} ${h.short}`.toLowerCase().includes(w)));
  const count = useMemo(() => { const on = (s.hotels ?? []).filter(weekOn).length; return { all: s.hotels?.length ?? 0, on, off: (s.hotels?.length ?? 0) - on }; }, [s.hotels]);
  const toFind = s.hotels ? board.toFind() : 0;
  const span = board.span();

  const press = async (h: ScheduleHotel, i: number) => {
    if (!dayOn(h, i)) {
      if (!board.turnOn(h.id, i)) { setOpen(h.id); setAddOn(i); }
      return;
    }
    const given = dayGiven(h, i);
    if (given) {
      const told = h.told[i]!;
      const what = told ? `${people(told)} already ${told === 1 ? 'has' : 'have'} a duty there. ${told === 1 ? 'It is' : 'They are'} cancelled and ${told === 1 ? 'the person gets' : 'each person gets'} an alert.` : `${n(given)} ${given === 1 ? 'shift that is' : 'shifts that are'} not sent yet will be removed.`;
      if (!(await ask(`Nobody needed at ${h.name} on ${longDay(board.date(i))}? ${what}`, told ? 'Cancel and tell them' : 'Remove them'))) return;
    }
    board.turnOff(h.id, i);
  };

  return (
    <>
      <div className="head">
        <div>
          <h1>Weekly schedule</h1>
          <p>
            <button className="btn quiet" style={{ minHeight: 36, padding: '0 12px', marginRight: 8 }} aria-label="Week before" onClick={() => go(addDays(week, -7))}>‹</button>
            {rangeText(week, addDays(week, 6))}{week === thisWeek ? ', this week' : week === addDays(thisWeek, 7) ? ', next week' : ''}
            <button className="btn quiet" style={{ minHeight: 36, padding: '0 12px', marginLeft: 8 }} aria-label="Next week" onClick={() => go(addDays(week, 7))}>›</button>
          </p>
        </div>
        {edit && week >= thisWeek && (
          <div className="row">
            <button className="btn plain" disabled={copying || !s.hotels} onClick={async () => { setCopying(true); await board.copyLast(); setShow('all'); setList(null); setCopying(false); }}>{copying ? 'Copying…' : 'Copy last week’s days'}</button>
            {toFind > 0 ? <Link className="btn primary" href={`/roster/auto?from=${span.from}&days=${span.days}`}>Find people for {n(toFind)} {toFind === 1 ? 'place' : 'places'}</Link>
              : <Link className="btn primary" href={`/roster?week=${week}`}>Open the roster</Link>}
          </div>
        )}
      </div>
      <p className="muted schedhint">{edit ? 'Press a day to add or remove it. Each week can be different. “Numbers” changes how many people come.' : 'The days each hotel needs staff, and how many.'} {edit && <span className="saved" role="status">{s.saving ? 'Saving…' : s.hotels ? '✓ Saved' : ''}</span>}</p>
      <div className="fillbar">
        <span className="pickrow">
          <button className={show === 'all' ? 'on' : ''} onClick={() => filter('all')}>All hotels ({count.all})</button>
          <button className={show === 'on' ? 'on' : ''} onClick={() => filter('on')}>With days ({count.on})</button>
          <button className={show === 'off' ? 'on' : ''} onClick={() => filter('off')}>No days yet ({count.off})</button>
        </span>
        <input type="search" aria-label="Find a hotel" placeholder="Find a hotel" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {(s.error || s.done) && (
        <div className="said">
          {s.error ? <p className="error" role="alert">⚠ {s.error}</p> : <p className="ok" role="status">✓ {s.done!.text}</p>}
          {s.done?.undo && <button type="button" className="undo" onClick={s.done.undo}>Undo</button>}
          <button type="button" aria-label="Close" onClick={board.close}>×</button>
        </div>
      )}

      {!s.hotels ? !s.error && <p className="muted">Loading</p> : s.hotels.length === 0 ? <p className="muted">No hotels yet. <Link href="/hotels">Add a hotel</Link> first.</p> : (
        <div className="card table-card scroll">
          <table className="list board sched">
            <thead>
              <tr>
                <th>Hotel</th>
                {DAYS.map((i) => <th key={i} className={`day${board.date(i) === today ? ' today' : ''}`}>{WEEKDAY_SHORT[i]} {Number(board.date(i).slice(8))}</th>)}
                <th />
              </tr>
            </thead>
            <tbody>
              {hotels.map((h) => (
                <Fragment key={h.id}>
                  <tr id={`h-${h.id}`}>
                    <td><b>{h.name}</b><span className="muted">{[h.fixed_week ? 'Same every week' : '', dayText(h)].filter(Boolean).join('. ') || 'No days yet'}</span></td>
                    {DAYS.map((i) => <td key={i} className="day"><Day h={h} i={i} date={board.date(i)} fixed={!edit || board.over(i)} over={board.over(i)} onPress={() => press(h, i)} /></td>)}
                    <td className="more"><button className="btn quiet" aria-expanded={open === h.id} onClick={() => { setAddOn(null); setOpen(open === h.id ? null : h.id); }}>{open === h.id ? 'Close' : 'Numbers'}</button></td>
                  </tr>
                  {open === h.id && (
                    <tr className="inside"><td colSpan={9}>
                      <Numbers key={addOn ?? 'x'} h={h} board={board} edit={edit} jobs={jobs} shifts={shifts.filter((x) => !x.hotel_id || x.hotel_id === h.id)} first={addOn} week={week} />
                    </td></tr>
                  )}
                </Fragment>
              ))}
              {hotels.length === 0 && <tr><td colSpan={9} className="muted">{words.length ? 'No hotel with that name here.' : show === 'off' ? 'Every hotel has days this week.' : 'No hotel has days this week yet.'}</td></tr>}
            </tbody>
            <tfoot>
              <tr>
                <td><b>All hotels</b><span className="muted">People each day</span></td>
                {DAYS.map((i) => {
                  const need = s.hotels!.reduce((a, h) => a + dayNeed(h, i), 0), empty = s.hotels!.reduce((a, h) => a + dayEmpty(h, i, board.date(i)), 0), short = board.over(i) ? 0 : s.hotels!.reduce((a, h) => a + dayShort(h, i, board.date(i)), 0);
                  return <td key={i} className="day"><b>{n(need)}</b><span className={empty ? 'warn' : 'muted'}>{empty ? `${n(empty)} to find` : short ? `${n(short)} short` : need && !board.over(i) ? 'All set' : ''}</span></td>;
                })}
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </>
  );
}

function Day({ h, i, date, fixed, over, onPress }: { h: ScheduleHotel; i: number; date: string; fixed: boolean; over: boolean; onPress: () => void }) {
  const need = dayNeed(h, i), given = dayGiven(h, i), empty = dayEmpty(h, i, date), short = dayShort(h, i, date), on = dayOn(h, i);
  const text = !on ? '' : over ? '' : !need ? 'Planned' : empty ? `${empty} to find` : short ? `${short} short` : 'All set';
  return (
    <button type="button" className={`pickday${on ? ' on' : ''}${over ? ' past' : ''}`} aria-pressed={on} disabled={fixed} onClick={onPress}
      title={on ? `${dayText(h, i) || people(given)}. ${given} planned` : undefined}
      aria-label={`${h.name}, ${longDay(date)}: ${on ? `${need || given} needed${text ? `, ${text.toLowerCase()}` : ''}` : 'nobody needed'}`}>
      {on ? <b>{need || given}</b> : <span aria-hidden>{fixed ? '–' : '+'}</span>}
      {text && <small className={empty || short ? 'warn' : ''}>{text}</small>}
    </button>
  );
}

/** A number that saves while typing. An empty box counts as nobody once it is left. */
function Count({ value, disabled, label, onChange }: { value: number; disabled: boolean; label: string; onChange: (n: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input type="number" inputMode="numeric" min={0} max={200} aria-label={label} disabled={disabled} className={value ? '' : 'zero'} value={text ?? String(value)}
      onFocus={(e) => e.target.select()} onBlur={() => { if (text === '') onChange(0); setText(null); }}
      onChange={(e) => { setText(e.target.value); if (e.target.value !== '' && Number.isFinite(Number(e.target.value))) onChange(Number(e.target.value)); }} />
  );
}

/** One hotel opened: how many of each job on each day, more staff, and if the week repeats. */
function Numbers({ h, board, edit, jobs, shifts, first, week }: { h: ScheduleHotel; board: ScheduleBoard; edit: boolean; jobs: JobRole[]; shifts: ShiftTemplate[]; first: number | null; week: string }) {
  const left = DAYS.filter((i) => !board.over(i));
  const [job, setJob] = useState('');
  const [shift, setShift] = useState('');
  const [many, setMany] = useState('1');
  const [days, setDays] = useState<number[]>(() => (first !== null ? [first] : left.filter((i) => dayNeed(h, i) > 0)));
  const [busy, setBusy] = useState(false);
  const jobId = job || jobs[0]?.id || '', shiftId = shift || shifts[0]?.id || '';
  const add = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    if (await board.add(h.id, { jobId, shiftId, count: Math.max(1, Number(many) || 1), days })) setMany('1');
    setBusy(false);
  }, [board, h.id, jobId, shiftId, many, days]);
  const takeBack = async (i: number, given: number) => {
    if (await ask(`Cancel ${n(given)} ${given === 1 ? 'duty' : 'duties'} at ${h.name} on ${longDay(board.date(i))}? The schedule needs nobody there. Everyone who was told gets an alert.`, 'Cancel and tell them')) board.takeBack(h.id, i);
  };
  const Left = ({ l, i }: { l: ScheduleLine; i: number }) => {
    const need = l.needed[i]!, given = l.given[i]!;
    if (board.over(i) || (!need && !given)) return null;
    if (given > need) return need ? <Link className="warn" href={`/roster?hotel=${h.id}&week=${week}`}>{given - need} too many</Link> : edit ? <button type="button" className="linklike warn" onClick={() => takeBack(i, given)}>Cancel {given}</button> : <span className="warn">{given} planned</span>;
    return <span className={given < need ? 'warn' : 'muted'}>{given < need ? `${need - given} ${lineOver(l, board.date(i)) ? 'short' : 'to find'}` : 'All set'}</span>;
  };
  const extra = DAYS.some((i) => h.extra[i]);
  return (
    <div className="numbers">
      {(h.lines.length > 0 || extra) && (
        <table>
          <thead><tr><th>Job and shift</th>{DAYS.map((i) => <th key={i}>{WEEKDAY_SHORT[i]} {Number(board.date(i).slice(8))}</th>)}</tr></thead>
          <tbody>
            {h.lines.map((l) => (
              <tr key={l.post_id}>
                <td><b>{l.job}{l.area_note && l.area_note !== 'Ask the supervisor' ? `, ${l.area_note}` : ''}</b><span className="muted">{l.shift}, {l.start} to {l.end}</span></td>
                {DAYS.map((i) => (
                  <td key={i}><Count value={l.needed[i]!} disabled={!edit || board.over(i)} label={`${l.job}, ${l.shift}, ${longDay(board.date(i))}`} onChange={(x) => board.setNeed(h.id, l.post_id, i, x)} /><Left l={l} i={i} /></td>
                ))}
              </tr>
            ))}
            {extra && (
              <tr>
                <td><b>Other people sent there</b><span className="muted">Own times, or a job that is not listed</span></td>
                {DAYS.map((i) => <td key={i}>{h.extra[i] ? <Link href={`/roster?hotel=${h.id}&week=${week}`}>{h.extra[i]}</Link> : <span className="muted">–</span>}</td>)}
              </tr>
            )}
          </tbody>
        </table>
      )}
      {edit && left.length > 0 && (
        <form className="addstaff" onSubmit={add}>
          <h3>{first !== null && !h.lines.length ? `Who does ${h.name} need on ${longDay(board.date(first))}?` : 'Add staff'}</h3>
          <div className="row">
            <input type="number" min={1} max={200} aria-label="How many" value={many} onChange={(e) => setMany(e.target.value)} />
            <select aria-label="Job" value={jobId} onChange={(e) => setJob(e.target.value)}>{jobs.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
            <select aria-label="Shift" value={shiftId} onChange={(e) => setShift(e.target.value)}>{shifts.map((x) => <option key={x.id} value={x.id}>{x.name}, {x.start_time.slice(0, 5)} to {x.end_time.slice(0, 5)}</option>)}</select>
            <span className="pickrow">{left.map((i) => <button key={i} type="button" className={days.includes(i) ? 'on' : ''} aria-pressed={days.includes(i)} onClick={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i].sort())}>{WEEKDAY_SHORT[i]} {Number(board.date(i).slice(8))}</button>)}</span>
            <button className="btn dark" disabled={busy || !days.length || !jobId || !shiftId}>{busy ? 'Adding…' : 'Add'}</button>
          </div>
        </form>
      )}
      <div className="row foot">
        {edit && <label className="row"><input type="checkbox" checked={h.fixed_week} onChange={() => board.setFixed(h.id, !h.fixed_week)} /> Same days every week</label>}
        {edit && h.fixed_week && <button type="button" className="linklike" onClick={() => board.setFixed(h.id, true)}>Repeat the week on this screen</button>}
        <span style={{ flex: 1 }} />
        {DAYS.some((i) => !board.over(i) && dayLeftOver(h, i) > 0 && dayNeed(h, i) > 0) && <span className="warn small">Some people are planned for places nobody needs.</span>}
        <Link className="btn quiet" href={`/roster?hotel=${h.id}&week=${week}`}>Open the roster</Link>
        {edit && left.some((i) => dayEmpty(h, i, board.date(i))) && <Link className="btn dark" href={`/roster/auto?hotel=${h.id}&from=${board.span().from}&days=${board.span().days}`}>Find people for {h.short}</Link>}
      </div>
    </div>
  );
}

export default function SchedulePage() {
  return <Suspense fallback={<p className="muted">Loading</p>}><ScheduleInner /></Suspense>;
}
