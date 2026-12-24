import type { SupabaseClient } from '@supabase/supabase-js';

type Db = SupabaseClient;

export type ShiftMissing = { duty_id: string; employee_id: string; full_name: string; phone: string; minutes_late: number };
export type ShiftGroup = {
  hotel_id: string; hotel_short: string; starts_at: string; ends_at: string;
  expected: number; clocked_in: number; missing: ShiftMissing[];
};
export type DutyClock = { clock_in_at: string | null; clock_out_at: string | null };

/** Running shifts today: how many are in at each hotel and start time, and who is missing. */
export async function shiftCheck(db: Db, date?: string): Promise<ShiftGroup[]> {
  const { data, error } = await db.rpc('shift_check', { p_date: date ?? null });
  if (error) throw new Error(error.message);
  return (data ?? []) as ShiftGroup[];
}

/** The clock-in and clock-out on record for one duty, if any. */
export async function dutyClock(db: Db, dutyId: string): Promise<DutyClock | null> {
  const { data, error } = await db.from('attendance_records').select('clock_in_at, clock_out_at').eq('duty_id', dutyId).maybeSingle();
  if (error) throw new Error(error.message);
  return data as DutyClock | null;
}
