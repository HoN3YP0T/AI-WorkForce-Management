import { createDuty, isPlanningLimit, listEmployees, listHotels, listJobRoles, listShifts, type Employee, type Hotel, type JobRole, type ShiftTemplate } from '@workforce/api';
import { Button, Input, Loading, Message, Screen, SectionLabel, T, Title, fontSemi, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, addDays, dubaiToday, isoWeekday } from '@workforce/validation';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

const hhmm = (t: string) => t.slice(0, 5);

/** Give a duty from scratch: job, person (free ones first), day, hotel and shift. */
export default function GiveDuty() {
  const { profile } = useAuth();
  const isOwner = profile?.role === 'owner';
  const plans = isOwner || profile?.role === 'operations';
  const today = dubaiToday();
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i));
  const [jobs, setJobs] = useState<JobRole[] | null>(null);
  const [staff, setStaff] = useState<Employee[]>([]);
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [shifts, setShifts] = useState<ShiftTemplate[]>([]);
  const [jobId, setJobId] = useState('');
  const [person, setPerson] = useState<Employee | null>(null);
  const [date, setDate] = useState(today);
  const [hotelId, setHotelId] = useState('');
  const [shiftId, setShiftId] = useState('');
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  useEffect(() => {
    const db = supabase();
    Promise.all([listJobRoles(db), listEmployees(db, { status: 'active' }), listHotels(db, { activeOnly: true }), listShifts(db)])
      .then(([j, e, h, s]) => { setJobs(j); setStaff(e); setHotels(h); setShifts(s.filter((x) => x.active)); })
      .catch((x) => setError(x instanceof Error ? x.message : String(x)));
  }, []);

  useEffect(() => {
    supabase().from('duties').select('employee_id').eq('work_date', date).neq('status', 'cancelled').not('employee_id', 'is', null)
      .then(({ data }) => setBusyIds(new Set((data ?? []).map((r: { employee_id: string }) => r.employee_id))));
  }, [date, ok]);

  if (!plans) return <Screen><Message error="Only the owner or operations can give duties." /></Screen>;
  if (!jobs) return error ? <Screen><Message error={error} /></Screen> : <Loading />;

  const people = staff.filter((x) => x.job_role_id === jobId)
    .sort((a, b) => Number(busyIds.has(a.id)) - Number(busyIds.has(b.id)) || a.full_name.localeCompare(b.full_name));
  const shiftList = shifts.filter((x) => !x.hotel_id || x.hotel_id === hotelId);
  const shift = shiftList.find((x) => x.id === shiftId) ?? null;
  const ready = !!person && !!hotelId && !!shift;
  const first = person?.full_name.split(' ')[0] ?? '';

  const send = async () => {
    if (!person || !shift) return;
    if (limit && reason.trim().length < 5) return setError('Write the reason for going over the limit (at least 5 letters).');
    setBusy(true);
    setError(null);
    try {
      await createDuty(supabase(), {
        employee_id: person.id, hotel_id: hotelId, date, start_time: hhmm(shift.start_time), end_time: hhmm(shift.end_time),
        break_minutes: shift.break_minutes, shift_kind: shift.kind, department: person.job_roles?.name ?? undefined, is_outdoor: false,
        override_reason: limit ? reason.trim() : undefined,
      }, { send: true });
      setOk(`Sent to ${person.full_name}: ${hotels.find((h) => h.id === hotelId)?.name ?? ''}, ${dayText(date)}, ${hhmm(shift.start_time)} to ${hhmm(shift.end_time)}.`);
      setPerson(null);
      setLimit(null);
      setReason('');
    } catch (x) {
      if (isPlanningLimit(x)) {
        setLimit((x as Error).message);
        if (!isOwner) setError(`${(x as Error).message}. Only the owner can go over this, with a written reason.`);
      } else setError(x instanceof Error ? x.message : String(x));
    } finally { setBusy(false); }
  };

  return (
    <Screen>
      <Title sub="Job, person, day, hotel and shift">Give a duty</Title>
      <Message ok={ok} />

      <SectionLabel>Job</SectionLabel>
      <View style={s.wrap}>
        {jobs.map((j) => <Chip key={j.id} label={j.name} on={j.id === jobId} onPress={() => { setJobId(j.id); setPerson(null); setOk(null); }} />)}
      </View>

      {jobId ? (
        <>
          <SectionLabel>{`Person, free on ${dayText(date)} first`}</SectionLabel>
          {people.map((x) => {
            const has = busyIds.has(x.id);
            const on = person?.id === x.id;
            return (
              <Pressable key={x.id} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => { setPerson(x); setLimit(null); setError(null); setOk(null); }}
                style={[s.row, on && { borderColor: colors.main }]}>
                <View style={{ flex: 1 }}>
                  <T style={{ fontFamily: fontSemi }}>{x.full_name}</T>
                  <T style={{ fontSize: 13, color: colors.textSecondary }}>{`ID ${x.staff_no}`}</T>
                </View>
                <T style={{ fontSize: 13, fontFamily: fontSemi, color: has ? colors.warning : colors.main }}>{has ? 'Has a duty' : 'Free'}</T>
              </Pressable>
            );
          })}
          {people.length === 0 && <T style={{ color: colors.textSecondary }}>Nobody has this job yet.</T>}
        </>
      ) : null}

      <SectionLabel>Day</SectionLabel>
      <View style={s.wrap}>
        {days.map((d) => <Chip key={d} label={d === today ? 'Today' : dayText(d)} on={d === date} onPress={() => { setDate(d); setLimit(null); }} />)}
      </View>

      <SectionLabel>Hotel</SectionLabel>
      <View style={s.wrap}>
        {hotels.map((h) => <Chip key={h.id} label={h.short_name || h.name} on={h.id === hotelId} onPress={() => { setHotelId(h.id); setShiftId(''); setLimit(null); }} />)}
      </View>

      {hotelId ? (
        <>
          <SectionLabel>Shift</SectionLabel>
          <View style={s.wrap}>
            {shiftList.map((x) => <Chip key={x.id} label={`${x.name} ${hhmm(x.start_time)}–${hhmm(x.end_time)}`} on={x.id === shiftId} onPress={() => { setShiftId(x.id); setLimit(null); }} />)}
          </View>
          {shiftList.length === 0 && <T style={{ color: colors.textSecondary }}>No shifts set up for this hotel.</T>}
        </>
      ) : null}

      {limit && isOwner ? (
        <View style={{ marginTop: 12 }}>
          <T style={{ color: colors.warning, marginBottom: 8 }}>{`⚠ ${limit}`}</T>
          <Input label="Your reason for going over this limit" value={reason} onChangeText={setReason} />
        </View>
      ) : null}
      <Message error={error} />
      <View style={{ marginTop: 12 }}>
        <Button label={ready ? (limit && isOwner ? `Send to ${first} anyway` : `Send duty to ${first}`) : 'Pick person, hotel and shift'} disabled={!ready} busy={busy} onPress={send} />
        <Button label="Back" kind="plain" onPress={() => router.back()} />
      </View>
    </Screen>
  );
}

function dayText(d: string) {
  return `${WEEKDAY_SHORT[isoWeekday(d) - 1]} ${Number(d.slice(8))}`;
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress} style={[s.chip, on && { backgroundColor: colors.main, borderColor: colors.main }]}>
      <T style={{ fontFamily: fontSemi, fontSize: 14, color: on ? '#FFFFFF' : colors.text }}>{label}</T>
    </Pressable>
  );
}

const s = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  chip: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: colors.line },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.card, borderRadius: 16, padding: 12, marginBottom: 8, borderWidth: 2, borderColor: 'transparent' },
});
