'use client';
import { correctAttendance } from '@workforce/api';
import { addDays, correctionInputSchema, dubaiMoment, dubaiTime } from '@workforce/validation';
import { Field, firstIssue } from '@/components/ui';
import { supabase } from '@/lib/supabase';

export type Fixing = {
  duty: { duty_id: string; full_name: string; work_date: string; starts_at: string; ends_at: string };
  field: 'clock_in_at' | 'clock_out_at';
};

/** Correct a clock-in or clock-out, with the reason that is kept in the change history. */
export function CorrectTime({ fixing, onClose, onError, onDone }: {
  fixing: Fixing; onClose: () => void; onError: (message: string) => void; onDone: () => void;
}) {
  const { duty, field } = fixing;
  return (
    <>
      <div className="back" style={{ background: 'rgba(11,21,80,0.35)' }} onClick={onClose} />
      <form className="pop" style={{ left: '50%', top: '25%', transform: 'translateX(-50%)', width: 420 }} onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const parsed = correctionInputSchema.safeParse({ field, time: fd.get('time'), reason: fd.get('reason') });
        if (!parsed.success) return onError(firstIssue(parsed.error));
        // A time before the duty's start on a night shift belongs to the next day.
        let at = dubaiMoment(duty.work_date, parsed.data.time);
        if (new Date(at).getTime() < new Date(duty.starts_at).getTime() - 6 * 3600_000) at = dubaiMoment(addDays(duty.work_date, 1), parsed.data.time);
        try {
          await correctAttendance(supabase(), duty.duty_id, parsed.data.field, at, parsed.data.reason);
          onDone();
        } catch (x) { onError((x as Error).message); }
        onClose();
      }}>
        <h3>Correct {field === 'clock_in_at' ? 'clock-in' : 'clock-out'}: {duty.full_name}</h3>
        <p className="muted" style={{ marginTop: 0 }}>Duty {dubaiTime(duty.starts_at)} to {dubaiTime(duty.ends_at)}</p>
        <Field label="Correct time" name="time" type="time" required autoFocus />
        <label className="field" style={{ marginTop: 12 }}>Reason (required, kept in the change history)<textarea name="reason" required minLength={5} /></label>
        <div className="row">
          <button className="btn dark" type="submit">Save correction</button>
          <button className="btn quiet" type="button" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </>
  );
}
