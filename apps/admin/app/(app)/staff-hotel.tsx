import {
  autoPick, listHotels, listShifts, quickAssign, quickStaffJobs, quickStaffPeople,
  type Hotel, type QuickAssignResult, type QuickJob, type QuickPerson, type ShiftTemplate,
} from '@workforce/api';
import { Button, Loading, Message, SectionLabel, T, fontHead, fontSemi, supabase, usePagePadding } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, addDays, dubaiToday, isoWeekday } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';

const initials = (n: string) => n.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();
const dayLabel = (d: string, today: string) =>
  d === today ? 'Today' : d === addDays(today, 1) ? 'Tomorrow' : `${WEEKDAY_SHORT[isoWeekday(d) - 1]} ${Number(d.slice(8))}`;
const hhmm = (t: string) => t.slice(0, 5);

type Step = 1 | 2 | 3;

/**
 * Quick staffing: pick a hotel, days and a shift, set how many of
 * each job, then the best free people are ticked. One tap gives everyone their duties.
 */
export default function StaffHotel() {
  const params = useLocalSearchParams<{ hotel?: string }>();
  const pad = usePagePadding();
  const today = dubaiToday();
  const days14 = useMemo(() => Array.from({ length: 14 }, (_, i) => addDays(today, i)), [today]);

  const [step, setStep] = useState<Step>(1);
  const [hotels, setHotels] = useState<Hotel[] | null>(null);
  const [shifts, setShifts] = useState<ShiftTemplate[]>([]);
  const [hotelId, setHotelId] = useState<string | null>(params.hotel ?? null);
  const [dates, setDates] = useState<string[]>([addDays(today, 1)]);
  const [shiftId, setShiftId] = useState<string | null>(null);
  const [jobs, setJobs] = useState<QuickJob[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [people, setPeople] = useState<Record<string, QuickPerson[]>>({});
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [send, setSend] = useState(true);
  const [result, setResult] = useState<QuickAssignResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const db = supabase();
      const [h, sh] = await Promise.all([listHotels(db, { activeOnly: true }), listShifts(db)]);
      setHotels(h);
      setShifts(sh);
      setHotelId((c) => c ?? h[0]?.id ?? null);
    })().catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const hotel = hotels?.find((h) => h.id === hotelId) ?? null;
  const hotelShifts = shifts.filter((x) => !x.hotel_id || x.hotel_id === hotelId);
  const shift = hotelShifts.find((x) => x.id === shiftId) ?? null;
  useEffect(() => {
    if (!shift && hotelShifts[0]) setShiftId(hotelShifts[0].id);
  }, [hotelId, shifts.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Jobs, free staff and empty places for this hotel and these days. Empty places start the counts.
  const sortedDates = [...dates].sort();
  const dateKey = sortedDates.join(',');
  useEffect(() => {
    if (!hotelId || dates.length === 0) { setJobs([]); return; }
    let live = true;
    setJobs(null);
    quickStaffJobs(supabase(), hotelId, sortedDates).then((j) => {
      if (!live) return;
      setJobs(j);
      setCounts(Object.fromEntries(j.map((x) => [x.job_role_id, Math.min(Math.ceil(x.empty_places / Math.max(1, dates.length)), x.free_staff)])));
    }).catch((e) => setError(e instanceof Error ? e.message : String(e)));
    return () => { live = false; };
  }, [hotelId, dateKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const chosenJobs = (jobs ?? []).filter((j) => (counts[j.job_role_id] ?? 0) > 0);
  const toggleDay = (d: string) => setDates((x) => (x.includes(d) ? (x.length > 1 ? x.filter((y) => y !== d) : x) : [...x, d]));
  const wholeWeek = () => setDates(Array.from({ length: 7 }, (_, i) => addDays(today, i + 1)));
  const daysText = sortedDates.length === 1 ? dayLabel(sortedDates[0]!, today)
    : `${sortedDates.length} days, ${dayLabel(sortedDates[0]!, today)} to ${dayLabel(sortedDates[sortedDates.length - 1]!, today)}`;

  const findPeople = async () => {
    if (!hotelId || !shiftId) return;
    setBusy(true);
    setError(null);
    try {
      const db = supabase();
      const lists = await Promise.all(chosenJobs.map((j) => quickStaffPeople(db, {
        hotelId, shiftId, dates: sortedDates, jobRoleId: j.job_role_id, limit: (counts[j.job_role_id] ?? 0) + 4,
      })));
      const map: Record<string, QuickPerson[]> = {};
      const pick = new Set<string>();
      chosenJobs.forEach((j, i) => {
        map[j.job_role_id] = lists[i]!;
        autoPick(lists[i]!, counts[j.job_role_id] ?? 0).forEach((id) => pick.add(id));
      });
      setPeople(map);
      setPicked(pick);
      setStep(2);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const assign = async () => {
    if (!hotelId || !shiftId) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await quickAssign(supabase(), { hotelId, shiftId, dates: sortedDates, employeeIds: [...picked], send }));
      setStep(3);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!hotels) return error ? <View style={[s.page, pad]}><Message error={error} /></View> : <Loading />;

  const header = (title: string, sub: string, back: () => void) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 16 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={back} style={s.back}>
        <Ionicons name="chevron-back" size={20} color={colors.text} />
      </Pressable>
      <View style={{ flex: 1 }}>
        <T style={s.small}>{sub}</T>
        <T style={{ fontFamily: fontHead, fontSize: 24 }}>{title}</T>
      </View>
    </View>
  );

  /* ---------- Step 3: done ---------- */
  if (step === 3 && result) {
    const names = new Map(Object.values(people).flat().map((p) => [p.employee_id, p.full_name]));
    return (
      <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={[s.page, pad, { alignItems: 'center' }]}>
        <View style={s.doneMark}><Ionicons name="checkmark" size={46} color={colors.highlight} /></View>
        <T style={{ fontFamily: fontHead, fontSize: 26, marginTop: 14 }}>{`${result.done} ${result.done === 1 ? 'duty' : 'duties'} ${result.sent ? 'sent' : 'saved as draft'}`}</T>
        <T style={{ color: colors.textSecondary, marginTop: 4, textAlign: 'center' }}>{`${hotel?.name} · ${daysText} · ${shift?.name}`}</T>
        <View style={[s.list, { alignSelf: 'stretch', marginTop: 18 }]}>
          {chosenJobs.map((j, i) => {
            const who = (people[j.job_role_id] ?? []).filter((p) => picked.has(p.employee_id)).map((p) => p.full_name.split(' ')[0]);
            return (
              <View key={j.job_role_id} style={[s.row, i === 0 && { borderTopWidth: 0 }]}>
                <T style={{ fontFamily: fontSemi, flex: 1 }}>{j.job_role}</T>
                <T style={{ color: colors.textSecondary, flexShrink: 1, textAlign: 'right' }}>{who.join(', ') || 'Nobody'}</T>
              </View>
            );
          })}
        </View>
        {result.failed.length > 0 && (
          <View style={[s.list, { alignSelf: 'stretch', marginTop: 12, backgroundColor: colors.warningSoft }]}>
            <T style={{ fontFamily: fontSemi, color: colors.warning, paddingTop: 12 }}>{`${result.failed.length} not given`}</T>
            {result.failed.map((f, i) => (
              <T key={i} style={{ color: colors.text, paddingVertical: 6 }}>{`${f.name ?? names.get(f.employee_id ?? '')}, ${f.date ? dayLabel(f.date, today) : ''}: ${f.reason}`}</T>
            ))}
          </View>
        )}
        <T style={{ color: colors.textSecondary, fontSize: 13, marginVertical: 14, textAlign: 'center' }}>
          {result.sent ? 'Staff see their new duties in MyWorkforce now.' : 'Send them from the roster on the website when you are ready.'}
        </T>
        <View style={{ alignSelf: 'stretch', gap: 10 }}>
          <Button label="Staff another hotel" onPress={() => { setStep(1); setResult(null); setPeople({}); setPicked(new Set()); setDates([addDays(today, 1)]); }} />
          <Button label="See the roster" kind="plain" onPress={() => router.replace('/roster')} />
        </View>
      </ScrollView>
    );
  }

  /* ---------- Step 2: pick people ---------- */
  if (step === 2) {
    const pickedCount = picked.size;
    return (
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <ScrollView contentContainerStyle={[s.page, { paddingTop: pad.paddingTop, paddingBottom: 24 }]}>
          {header('Pick people', `${hotel?.short_name} · ${daysText} · ${shift?.name}`, () => setStep(1))}
          <View style={s.tip}>
            <Ionicons name="sparkles-outline" size={18} color={colors.main} />
            <T style={{ flex: 1, fontFamily: fontSemi, fontSize: 13 }}>Best matches are ticked: right job, free on these days, under 48 hours, papers valid.</T>
          </View>
          {chosenJobs.map((j) => {
            const need = counts[j.job_role_id] ?? 0;
            const list = people[j.job_role_id] ?? [];
            const got = list.filter((p) => picked.has(p.employee_id)).length;
            return (
              <View key={j.job_role_id} style={{ marginTop: 14 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <SectionLabel style={{ marginTop: 0, marginBottom: 0 }}>{`${j.job_role} · ${need} needed`}</SectionLabel>
                  <View style={[s.pill, { backgroundColor: got >= need ? colors.tint : colors.warningSoft }]}>
                    <T style={{ fontFamily: fontSemi, fontSize: 12, color: got >= need ? colors.main : colors.warning }}>{`${got} of ${need} picked`}</T>
                  </View>
                </View>
                <View style={s.list}>
                  {list.map((p, i) => {
                    const on = picked.has(p.employee_id);
                    const warn = p.problems.length > 0 || !p.free_all_days;
                    const why = !p.free_all_days && !p.problems.length ? 'Already works one of these days' : p.reason;
                    return (
                      <Pressable key={p.employee_id} disabled={p.blocked} accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled: p.blocked }}
                        onPress={() => setPicked((x) => { const n = new Set(x); if (n.has(p.employee_id)) n.delete(p.employee_id); else n.add(p.employee_id); return n; })}
                        style={[s.row, i === 0 && { borderTopWidth: 0 }, p.blocked && { opacity: 0.55 }]}>
                        <View style={[s.check, on ? { backgroundColor: colors.main, borderColor: colors.main } : null]}>
                          {on ? <Ionicons name="checkmark" size={16} color={colors.highlight} /> : null}
                        </View>
                        <View style={s.av}><T style={{ fontFamily: fontSemi, fontSize: 13, color: colors.main }}>{initials(p.full_name)}</T></View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <T style={{ fontFamily: fontSemi }}>{p.full_name}</T>
                          <T style={{ fontSize: 12, color: warn ? colors.warning : colors.textSecondary }}>{`${why} · ${Math.round(p.week_minutes / 60)} h this week`}</T>
                        </View>
                      </Pressable>
                    );
                  })}
                  {list.length === 0 && <T style={{ color: colors.textSecondary, paddingVertical: 14 }}>Nobody with this job is free.</T>}
                </View>
              </View>
            );
          })}
          <Message error={error} />
        </ScrollView>
        <View style={[s.bar, { paddingBottom: pad.paddingBottom - 8 }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <T style={{ color: colors.textSecondary }}>{send ? 'Send to staff now' : 'Save as draft, send later'}</T>
            <Switch value={send} onValueChange={setSend} trackColor={{ true: colors.main, false: colors.disabled }} thumbColor={send ? colors.highlight : '#fff'}
              accessibilityLabel="Send to staff now" />
          </View>
          <Button label={`Assign ${pickedCount * sortedDates.length} ${pickedCount * sortedDates.length === 1 ? 'duty' : 'duties'}`}
            disabled={pickedCount === 0} busy={busy} onPress={assign} />
        </View>
      </View>
    );
  }

  /* ---------- Step 1: hotel, days, shift, how many ---------- */
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView contentContainerStyle={[s.page, { paddingTop: pad.paddingTop, paddingBottom: 24 }]}>
        {header('Staff a hotel', 'Quick staffing', () => router.back())}
        <SectionLabel>Hotel</SectionLabel>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {hotels.map((h) => (
            <Pressable key={h.id} accessibilityRole="button" accessibilityState={{ selected: h.id === hotelId }} onPress={() => setHotelId(h.id)}
              style={[s.chip, h.id === hotelId && { backgroundColor: colors.main, borderColor: colors.main }]}>
              <Ionicons name="business-outline" size={16} color={h.id === hotelId ? colors.highlight : colors.main} />
              <T style={{ fontFamily: fontSemi, color: h.id === hotelId ? '#fff' : colors.text }}>{h.short_name}</T>
            </Pressable>
          ))}
        </ScrollView>

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 10 }}>
          <SectionLabel>Which days</SectionLabel>
          <Pressable accessibilityRole="button" onPress={wholeWeek} style={{ padding: 8 }}>
            <T style={{ fontFamily: fontSemi, color: colors.main }}>Whole week</T>
          </Pressable>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {days14.map((d) => {
            const on = dates.includes(d);
            return (
              <Pressable key={d} accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={() => toggleDay(d)}
                style={[s.chip, on && { backgroundColor: colors.main, borderColor: colors.main }]}>
                <T style={{ fontFamily: fontSemi, color: on ? '#fff' : colors.text }}>{dayLabel(d, today)}</T>
              </Pressable>
            );
          })}
        </ScrollView>

        <SectionLabel style={{ marginTop: 16 }}>Which shift</SectionLabel>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {hotelShifts.map((x) => (
            <Pressable key={x.id} accessibilityRole="button" accessibilityState={{ selected: x.id === shiftId }} onPress={() => setShiftId(x.id)}
              style={[s.chip, x.id === shiftId && { backgroundColor: colors.highlight, borderColor: colors.highlight }]}>
              <T style={{ fontFamily: fontSemi, color: colors.main }}>{x.name}</T>
            </Pressable>
          ))}
        </View>
        {shift && <T style={{ color: colors.textSecondary, fontSize: 13, marginTop: 6 }}>{`${hhmm(shift.start_time)} to ${hhmm(shift.end_time)}, ${shift.break_minutes} min break`}</T>}
        {hotelShifts.length === 0 && <T style={{ color: colors.textSecondary }}>No shifts yet. Add one in Clients, Shift times.</T>}

        <SectionLabel style={{ marginTop: 16 }}>How many people</SectionLabel>
        {!jobs ? <Loading /> : (
          <View style={s.list}>
            {jobs.map((j, i) => {
              const n = counts[j.job_role_id] ?? 0;
              const set = (v: number) => setCounts((c) => ({ ...c, [j.job_role_id]: Math.max(0, Math.min(v, j.free_staff)) }));
              return (
                <View key={j.job_role_id} style={[s.row, i === 0 && { borderTopWidth: 0 }]}>
                  <View style={{ flex: 1 }}>
                    <T style={{ fontFamily: fontSemi }}>{j.job_role}</T>
                    <T style={{ fontSize: 12, color: colors.textSecondary }}>
                      {`${j.free_staff} free${j.empty_places ? ` · ${j.empty_places} empty ${j.empty_places === 1 ? 'place' : 'places'} here` : ''}`}
                    </T>
                  </View>
                  <Pressable accessibilityRole="button" accessibilityLabel={`One less ${j.job_role}`} onPress={() => set(n - 1)} style={[s.step, { backgroundColor: colors.quiet }]}>
                    <Ionicons name="remove" size={18} color={colors.text} />
                  </Pressable>
                  <T style={{ width: 30, textAlign: 'center', fontFamily: fontHead, fontSize: 18, color: n ? colors.text : colors.textSecondary }}>{String(n)}</T>
                  <Pressable accessibilityRole="button" accessibilityLabel={`One more ${j.job_role}`} onPress={() => set(n + 1)} style={[s.step, { backgroundColor: colors.main }]}>
                    <Ionicons name="add" size={18} color={colors.highlight} />
                  </Pressable>
                </View>
              );
            })}
          </View>
        )}
        <Message error={error} />
      </ScrollView>
      <View style={[s.bar, { flexDirection: 'row', alignItems: 'center', gap: 12, paddingBottom: pad.paddingBottom - 8 }]}>
        <View style={{ flex: 1 }}>
          <T style={{ fontFamily: fontSemi }}>{`${total} ${total === 1 ? 'person' : 'people'}`}</T>
          <T style={{ fontSize: 12, color: colors.textSecondary }}>{`${daysText} · ${shift?.name ?? 'no shift'}`}</T>
        </View>
        <View style={{ width: 170 }}>
          <Button label="Find staff" disabled={total === 0 || !shiftId} busy={busy} onPress={findPeople} />
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  page: { paddingHorizontal: 20 },
  small: { fontFamily: fontSemi, fontSize: 12, color: colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.6 },
  back: { width: 44, height: 44, borderRadius: 14, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 14, borderRadius: 14, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line },
  list: { backgroundColor: colors.card, borderRadius: 22, paddingHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 60, paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.line },
  step: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  check: { width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: colors.disabled, alignItems: 'center', justifyContent: 'center' },
  av: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.quiet, alignItems: 'center', justifyContent: 'center' },
  pill: { height: 26, paddingHorizontal: 10, borderRadius: 13, justifyContent: 'center' },
  tip: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.tint, borderRadius: 18, padding: 12 },
  bar: { backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 16, paddingTop: 12 },
  doneMark: { width: 92, height: 92, borderRadius: 30, backgroundColor: colors.main, alignItems: 'center', justifyContent: 'center' },
});
