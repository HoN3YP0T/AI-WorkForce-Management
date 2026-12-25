import { createDuty, dutyTold, fillSuggestions, isPlanningLimit, listHotels, listJobRoles, listShifts, staffPage, type Hotel, type JobRole, type ShiftTemplate } from '@workforce/api';
import { Avatar, Button, Input, Loading, Message, Screen, SearchBox, SectionLabel, T, Tick, Title, fontSemi, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, addDays, dubaiMoment, dubaiToday, isoWeekday } from '@workforce/validation';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { HotelPicker } from '../../components/hotel-picker';

const hhmm = (t: string) => t.slice(0, 5);

type Person = { id: string; full_name: string; note: string; warn?: boolean; blocked?: boolean };

/** Give one duty: say where and when, then pick from the best free people or search for anyone. */
export default function GiveDuty() {
  const { profile } = useAuth();
  const isOwner = profile?.role === 'owner';
  const plans = isOwner || profile?.role === 'operations';
  const today = dubaiToday();
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i));
  const [jobs, setJobs] = useState<JobRole[] | null>(null);
  const [people, setPeople] = useState<Person[] | null>(null);
  const [search, setSearch] = useState('');
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [shifts, setShifts] = useState<ShiftTemplate[]>([]);
  const [jobId, setJobId] = useState('');
  const [person, setPerson] = useState<Person | null>(null);
  const [date, setDate] = useState(today);
  const [hotelId, setHotelId] = useState('');
  const [shiftId, setShiftId] = useState('');
  const [limit, setLimit] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  useEffect(() => {
    const db = supabase();
    Promise.all([listJobRoles(db), listHotels(db, { activeOnly: true }), listShifts(db)])
      .then(([j, h, s]) => { setJobs(j); setHotels(h); setShifts(s.filter((x) => x.active)); })
      .catch((x) => setError(x instanceof Error ? x.message : String(x)));
  }, []);

  const shiftList = shifts.filter((x) => !x.hotel_id || x.hotel_id === hotelId);
  const shift = shiftList.find((x) => x.id === shiftId) ?? null;
  // The best free people for this job, hotel and time; or anyone by name when searching.
  useEffect(() => {
    if (!jobId || !shift || !hotelId) return setPeople(null);
    let stale = false;
    const h = setTimeout(async () => {
      try {
        const start = hhmm(shift.start_time), end = hhmm(shift.end_time);
        const found: Person[] = search.trim()
          ? (await staffPage(supabase(), { search, jobId }, 0, 12)).rows.map((x) => ({ id: x.id, full_name: x.full_name, note: `ID ${x.staff_no}` }))
          : (await fillSuggestions(supabase(), { hotelId, startsAt: dubaiMoment(date, start), endsAt: dubaiMoment(end <= start ? addDays(date, 1) : date, end), breakMinutes: shift.break_minutes, jobRoleId: jobId, outdoor: false }))
            .slice(0, 12).map((x) => ({ id: x.employee_id, full_name: x.full_name, note: `${x.reason}, ${Math.round(x.week_minutes / 60)} h this week`, warn: x.problems.length > 0, blocked: x.blocked }));
        if (!stale) setPeople(found);
      } catch (x) { if (!stale) setError(x instanceof Error ? x.message : String(x)); }
    }, search ? 250 : 0);
    return () => { stale = true; clearTimeout(h); };
  }, [jobId, shift, hotelId, date, search, ok]);

  if (!plans) return <Screen><Message error="Only the owner or operations can give duties." /></Screen>;
  if (!jobs) return error ? <Screen><Message error={error} /></Screen> : <Loading />;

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
        break_minutes: shift.break_minutes, shift_kind: shift.kind, department: jobs?.find((j) => j.id === jobId)?.name, is_outdoor: false,
        override_reason: limit ? reason.trim() : undefined,
      }, { send: true });
      setOk(`${await dutyTold(supabase(), { id: person.id, name: person.full_name })} ${hotels.find((h) => h.id === hotelId)?.name ?? ''}, ${dayText(date)}, ${hhmm(shift.start_time)} to ${hhmm(shift.end_time)}.`);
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
      <Title sub="Say where and when, then pick the best person">Give a duty</Title>
      <SectionLabel>Job</SectionLabel>
      <View style={s.wrap}>
        {jobs.map((j) => <Chip key={j.id} label={j.name} on={j.id === jobId} onPress={() => { setJobId(j.id); setPerson(null); setOk(null); }} />)}
      </View>

      <SectionLabel>Day</SectionLabel>
      <View style={s.wrap}>
        {days.map((d) => <Chip key={d} label={d === today ? 'Today' : dayText(d)} on={d === date} onPress={() => { setDate(d); setLimit(null); }} />)}
      </View>

      <SectionLabel>Hotel</SectionLabel>
      <HotelPicker hotels={hotels} value={hotelId} onChange={(id) => { setHotelId(id); setShiftId(''); setPerson(null); setLimit(null); }} />

      {hotelId ? (
        <>
          <SectionLabel>Shift</SectionLabel>
          <View style={s.wrap}>
            {shiftList.map((x) => <Chip key={x.id} label={`${x.name} ${hhmm(x.start_time)}–${hhmm(x.end_time)}`} on={x.id === shiftId} onPress={() => { setShiftId(x.id); setLimit(null); }} />)}
          </View>
          {shiftList.length === 0 && <T style={{ color: colors.textSecondary }}>No shifts set up for this hotel.</T>}
        </>
      ) : null}

      {people ? (
        <>
          <SectionLabel>{search ? 'People found' : 'Best free people'}</SectionLabel>
          <View style={{ flexDirection: 'row', marginBottom: 10 }}><SearchBox value={search} onChange={setSearch} placeholder="Or search anyone with this job" /></View>
          {people.map((x) => {
            const on = person?.id === x.id;
            return (
              <Pressable key={x.id} disabled={x.blocked} accessibilityRole="button" accessibilityState={{ selected: on, disabled: x.blocked }} onPress={() => { setPerson(x); setLimit(null); setError(null); setOk(null); }}
                style={[s.row, on && { borderColor: colors.main }, x.blocked && { opacity: 0.5 }]}>
                <Avatar name={x.full_name} size={40} />
                <View style={{ flex: 1 }}>
                  <T style={{ fontFamily: fontSemi }}>{x.full_name}</T>
                  <T style={{ fontSize: 13.5, color: x.warn ? colors.warning : colors.textSecondary }}>{x.note}</T>
                </View>
                {on ? <Tick on /> : null}
              </Pressable>
            );
          })}
          {people.length === 0 && <T style={{ color: colors.textSecondary }}>Nobody found.</T>}
        </>
      ) : null}

      {limit && isOwner ? (
        <View style={{ marginTop: 12 }}>
          <T style={{ color: colors.warning, marginBottom: 8 }}>{`⚠ ${limit}`}</T>
          <Input label="Your reason for going over this limit" value={reason} onChangeText={setReason} />
        </View>
      ) : null}
      <Message error={error} ok={ok} />
      <View style={{ marginTop: 12 }}>
        <Button label={!ready && ok ? 'Pick the next person' : ready ? (limit && isOwner ? `Send to ${first} anyway` : `Send duty to ${first}`) : 'Pick job, hotel, shift and person'} disabled={!ready} busy={busy} onPress={send} />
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
