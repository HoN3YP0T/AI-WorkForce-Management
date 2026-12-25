'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { dayGiven, dayNeed, dayOn, dayWants, likeBefore, shiftBegan, wantKey, wantsText, wantsTotal, wouldLose, type DayWants, type JobRole, type ScheduleBoard, type ScheduleHotel, type ShiftTemplate } from '@workforce/api';
import { WEEKDAY_LONG, WEEKDAY_SHORT, dubaiToday, longDay } from '@workforce/validation';
import { ask } from '@/components/ask';

const people = (x: number) => `${x.toLocaleString('en-US')} ${x === 1 ? 'person' : 'people'}`;
const hhmm = (t: string) => t.slice(0, 5);

/** One day at one hotel: the office chooses how many of each job, for each shift. A new day starts empty. */
export function DayStaff({ h, i, board, jobs, shifts, onClose }: { h: ScheduleHotel; i: number; board: ScheduleBoard; jobs: JobRole[]; shifts: ShiftTemplate[]; onClose: () => void }) {
  const router = useRouter();
  const box = useRef<HTMLDialogElement>(null);
  const date = board.date(i);
  const [wants, setWants] = useState<DayWants>(() => dayWants(h, i));
  const [also, setAlso] = useState<number[]>([]);
  const [busy, setBusy] = useState<'save' | 'find' | null>(null);
  const today = date === dubaiToday(), started = (s: ShiftTemplate) => shiftBegan(date, s);
  const count = (s: string, w = wants) => jobs.reduce((a, j) => a + (w[wantKey(j.id, s)] ?? 0), 0);
  // Opens on a shift that has people, else on the first one that can still be filled.
  const [shift, setShift] = useState(() => (shifts.find((s) => count(s.id) && !started(s)) ?? shifts.find((s) => count(s.id)) ?? shifts.find((s) => !started(s)) ?? shifts[0])?.id ?? '');
  useEffect(() => { box.current?.showModal(); }, []);
  const now = shifts.find((s) => s.id === shift), closed = !!now && started(now);
  const like = today ? null : likeBefore(h, i);
  // Today is left out: part of its work is already done.
  const others = [0, 1, 2, 3, 4, 5, 6].filter((d) => d !== i && !board.over(d) && board.date(d) > dubaiToday());
  const sum = wantsTotal(wants), replaced = also.filter((d) => dayNeed(h, d) > 0).sort();
  const put = (job: string, x: number) => setWants((w) => { const next = { ...w, [wantKey(job, shift)]: Math.max(0, Math.min(200, Math.round(x) || 0)) }; if (!next[wantKey(job, shift)]) delete next[wantKey(job, shift)]; return next; });

  const save = async (find: boolean) => {
    const days = [i, ...also].sort(), lose = wouldLose(h, days, wants);
    if (lose && !(await ask(`Cancel ${lose} ${lose === 1 ? 'duty' : 'duties'} at ${h.name}? ${people(lose)} ${lose === 1 ? 'is' : 'are'} planned for work you took away. Everyone who was already told gets an alert.`, 'Cancel and tell them'))) return;
    setBusy(find ? 'find' : 'save');
    const ok = await board.setDays(h.id, days, wants);
    setBusy(null);
    if (!ok) return;
    onClose();
    if (find) router.push(`/roster/auto?hotel=${h.id}&from=${date}&days=${Math.max(1, days[days.length - 1]! - i + 1)}`);
  };
  const nobody = async () => {
    const given = dayGiven(h, i), told = h.told[i]!;
    if (given && !(await ask(`Nobody needed at ${h.name} on ${longDay(date)}? ${told ? `${people(told)} already ${told === 1 ? 'has' : 'have'} a duty there. ${told === 1 ? 'It is' : 'They are'} cancelled and ${told === 1 ? 'the person gets' : 'each person gets'} an alert.` : `${given} ${given === 1 ? 'shift that is' : 'shifts that are'} not sent yet will be removed.`}`, told ? 'Cancel and tell them' : 'Remove them'))) return;
    onClose();
    board.turnOff(h.id, i);
  };

  return (
    <dialog ref={box} className="ask daystaff" aria-labelledby="day-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <div className="top"><div><h2 id="day-title">{h.name}</h2><p>{longDay(date)}. Who do they need?</p></div><button type="button" className="x" aria-label="Close" onClick={onClose}>×</button></div>
      <div className="pickrow" role="group" aria-label="Shift">
        {shifts.map((s) => <button key={s.id} type="button" className={s.id === shift ? 'on' : ''} aria-pressed={s.id === shift} onClick={() => setShift(s.id)}>{s.name} <span className="muted">{hhmm(s.start_time)} to {hhmm(s.end_time)}{started(s) ? ', started' : ''}</span>{count(s.id) > 0 && <em>{count(s.id)}</em>}</button>)}
      </div>
      <ul>
        {jobs.map((j) => {
          const x = wants[wantKey(j.id, shift)] ?? 0;
          return (
            <li key={j.id} className={x ? 'on' : ''}>
              <span>{j.name}</span>
              <button type="button" aria-label={`One less ${j.name}`} disabled={!x || closed} onClick={() => put(j.id, x - 1)}>−</button>
              <input type="number" inputMode="numeric" min={0} max={200} aria-label={`${j.name}, how many`} disabled={closed} value={x || ''} placeholder="0" onFocus={(e) => e.target.select()} onChange={(e) => put(j.id, Number(e.target.value))} />
              <button type="button" aria-label={`One more ${j.name}`} disabled={closed} onClick={() => put(j.id, x + 1)}>+</button>
            </li>
          );
        })}
      </ul>
      {closed && <p className="sum">This shift has already started. Change its people on the roster.</p>}
      {others.length > 0 && (
        <div className="also"><span className="muted">Same staff also on</span>
          <span className="pickrow">{others.map((d) => <button key={d} type="button" className={also.includes(d) ? 'on' : ''} aria-pressed={also.includes(d)} onClick={() => setAlso(also.includes(d) ? also.filter((x) => x !== d) : [...also, d])}>{WEEKDAY_SHORT[d]} {Number(board.date(d).slice(8))}{dayNeed(h, d) > 0 && <span className="muted"> ({dayNeed(h, d)})</span>}</button>)}</span>
        </div>
      )}
      <p className="sum" role="status">{sum ? <><b>{people(sum)}</b>: {wantsText(wants, jobs, shifts)}</> : 'Nobody chosen yet.'}{!sum && like && <> <button type="button" className="linklike" onClick={() => setWants(like.wants)}>Use the same as {like.name} ({people(wantsTotal(like.wants))})</button></>}</p>
      {replaced.length > 0 && <p className="muted">This replaces what {replaced.map((d) => WEEKDAY_LONG[d]).join(' and ')} had before.</p>}
      {board.get().error && <p className="error" role="alert">⚠ {board.get().error}</p>}
      <div className="row">
        {dayOn(h, i) && <button type="button" className="btn danger" disabled={!!busy} onClick={nobody}>Nobody this day</button>}
        <span style={{ flex: 1 }} />
        <button type="button" className="btn quiet" disabled={!!busy || !sum} onClick={() => save(false)}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
        <button type="button" className="btn primary" disabled={!!busy || !sum} onClick={() => save(true)}>{busy === 'find' ? 'Saving…' : 'Save and find people'}</button>
      </div>
    </dialog>
  );
}
