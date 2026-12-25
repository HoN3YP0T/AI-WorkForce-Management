import {
  giveDuties, giveGroup, giveWhy, notReached, listHotels, listShifts, openPosts,
  type GivePerson, type GiveResult, type GiveWork, type Hotel, type OpenPost, type ShiftTemplate,
} from '@workforce/api';
import { Avatar, Button, DarkTitle, DarkTop, Input, Loading, Message, SectionLabel, T, Tick, fontHead, fontSemi, supabase, useAuth, usePagePadding } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, addDays, dubaiTime, dubaiToday, isoWeekday } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { HotelPicker } from '../../components/hotel-picker';
import { readTime } from '../../lib/time';

const SHOWN = 30;
const OWN = 'own';
const hhmm = (t: string) => t.slice(0, 5);
const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const dayLabel = (d: string, today: string) =>
  d === today ? 'Today' : d === addDays(today, 1) ? 'Tomorrow' : `${WEEKDAY_SHORT[isoWeekday(d) - 1]} ${Number(d.slice(8))}`;

/** Give everyone picked in People the same duty. Each choice is checked first, so it shows who can take it before anything is sent. */
export default function GiveMany() {
  const params = useLocalSearchParams<{ ids: string; day?: string }>();
  const ids = useMemo(() => (params.ids ?? '').split(',').filter(Boolean), [params.ids]);
  const { profile } = useAuth();
  const pad = usePagePadding();
  const today = dubaiToday();
  const days14 = useMemo(() => Array.from({ length: 14 }, (_, i) => addDays(today, i)), [today]);
  const [hotels, setHotels] = useState<Hotel[] | null>(null);
  const [shifts, setShifts] = useState<ShiftTemplate[]>([]);
  const [hotelId, setHotelId] = useState<string | null>(null);
  const [dates, setDates] = useState<string[]>([days14.find((d) => d === params.day) ?? addDays(today, 1)]);
  const [shiftId, setShiftId] = useState<string | null>(null);
  const [own, setOwn] = useState({ start: '07:00', end: '16:00', brk: '60' });
  const [details, setDetails] = useState(false);
  const [more, setMore] = useState({ pickup_time: '', pickup_place: '', area: '', uniform: '' });
  const [empty, setEmpty] = useState<OpenPost[]>([]);
  const [move, setMove] = useState(false);
  const [reason, setReason] = useState('');
  const [send, setSend] = useState(true);
  const [plan, setPlan] = useState<GiveResult | null>(null);
  const [checked, setChecked] = useState<number | null>(null); // how many are checked so far; null when no check is running
  const [out, setOut] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<GiveResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const turn = useRef(0);

  useEffect(() => {
    const db = supabase();
    Promise.all([listHotels(db, { activeOnly: true }), listShifts(db)]).then(([h, s]) => { setHotels(h); setShifts(s); })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const hotel = hotels?.find((h) => h.id === hotelId) ?? null;
  const hotelShifts = shifts.filter((x) => !x.hotel_id || x.hotel_id === hotelId);
  const shift = hotelShifts.find((x) => x.id === shiftId) ?? null;
  const start = readTime(own.start), end = readTime(own.end), brk = Number(own.brk || 0);
  const work: GiveWork | null = shift ? { shift: shift.id }
    : shiftId === OWN && start && end && start !== end && brk >= 0 && brk <= 180 ? { start, end, break: Math.round(brk) } : null;
  const hours = shift ? `${shift.name}, ${hhmm(shift.start_time)} to ${hhmm(shift.end_time)}` : `${start} to ${end}`;
  const sorted = [...dates].sort();
  const overLimit = reason.trim().length >= 5 ? reason.trim() : '';
  const ready = !!hotelId && !!work && ids.length > 0;
  const key = JSON.stringify([hotelId, sorted, work, move, overLimit]);

  // Look again after every choice. An older check stops as soon as a newer one starts.
  useEffect(() => {
    const n = ++turn.current;
    if (!ready || result) return;
    setChecked(0);
    const t = setTimeout(async () => {
      try {
        const r = await giveDuties(supabase(), { employeeIds: ids, hotelId: hotelId!, dates: sorted, work: work!, send, move, reason: overLimit },
          { check: true, onProgress: (x) => { if (n === turn.current) setChecked(x); }, stop: () => n !== turn.current });
        if (n === turn.current) { setPlan(r); setError(null); setChecked(null); }
      } catch (e) { if (n === turn.current) { setPlan(null); setError(e instanceof Error ? e.message : String(e)); setChecked(null); } }
    }, 300);
    return () => clearTimeout(t);
  }, [key, ready, result]); // eslint-disable-line react-hooks/exhaustive-deps

  // The places this hotel still has empty for this shift, so the office sees how many it needs.
  useEffect(() => {
    setEmpty([]);
    if (!hotelId) return;
    let stale = false;
    openPosts(supabase(), sorted[0]!, sorted[sorted.length - 1]!, hotelId).then((x) => { if (!stale) setEmpty(x); }).catch(() => {});
    return () => { stale = true; };
  }, [hotelId, sorted.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  if (profile && !['owner', 'operations'].includes(profile.role)) return <View style={[s.page, pad]}><Message error="Only the owner or operations can give duties." /></View>;
  if (!hotels) return error ? <View style={[s.page, pad]}><Message error={error} /></View> : <Loading />;

  const people = plan?.people ?? [];
  const group = (g: ReturnType<typeof giveGroup>) => people.filter((x) => giveGroup(x) === g);
  const readyOnes = group('ready');
  const going = readyOnes.filter((x) => !out.has(x.employee_id));
  const duties = going.reduce((a, x) => a + x.given.length, 0);
  const movable = people.filter((x) => x.moved > 0 || x.failed.some((f) => f.can_move)).length;
  const limited = people.filter((x) => x.failed.some((f) => f.kind === 'limit')).length;
  const daysText = sorted.length === 1 ? dayLabel(sorted[0]!, today) : `${sorted.length} days, ${dayLabel(sorted[0]!, today)} to ${dayLabel(sorted[sorted.length - 1]!, today)}`;
  const needs = shift ? Object.entries(empty.filter((x) => x.missing > 0 && dates.includes(x.work_date) && dubaiTime(x.starts_at) === hhmm(shift.start_time) && dubaiTime(x.ends_at) === hhmm(shift.end_time))
    .reduce<Record<string, number>>((a, x) => ({ ...a, [x.job_role]: (a[x.job_role] ?? 0) + x.missing }), {})) : [];
  const toggleDay = (d: string) => setDates((x) => (x.includes(d) ? (x.length > 1 ? x.filter((y) => y !== d) : x) : [...x, d]));

  const give = async () => {
    if (!hotelId || !work) return;
    setBusy(true);
    setChecked(0);
    setError(null);
    try {
      setResult(await giveDuties(supabase(), { employeeIds: going.map((x) => x.employee_id), hotelId, dates: sorted, work: { ...work, ...more }, send, move, reason: overLimit }, { onProgress: setChecked }));
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); setChecked(null); }
  };

  if (result) {
    const missed = result.people.filter((x) => x.failed.length);
    const got = result.people.filter((x) => x.given.length).length - result.no_login.length, quiet = notReached([result]);
    return (
      <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={[s.page, pad, { alignItems: 'center' }]}>
        <View style={s.doneMark}><Ionicons name="checkmark" size={46} color={colors.highlight} /></View>
        <T style={{ fontFamily: fontHead, fontSize: 26, marginTop: 14 }}>{`${plural(result.duties, 'duty', 'duties')} ${result.sent ? 'sent' : 'saved as drafts'}`}</T>
        <T style={{ color: colors.textSecondary, marginTop: 4, textAlign: 'center' }}>{`${hotel?.name}, ${daysText}, ${hours}`}</T>
        <T style={{ color: colors.textSecondary, marginTop: 12, textAlign: 'center' }}>
          {result.sent ? (got > 0 ? `${plural(got, 'person gets', 'people get')} an alert in MyWorkforce now.` : '') : 'Send them from the roster on the website when you are ready.'}
          {result.moved > 0 ? ` ${plural(result.moved, 'duty was', 'duties were')} moved here, and ${result.moved === 1 ? 'the old place is' : 'the old places are'} empty now.` : ''}
        </T>
        {quiet && (
          <View style={[s.list, { alignSelf: 'stretch', marginTop: 16, paddingVertical: 12, backgroundColor: colors.warningSoft }]}>
            <T style={{ fontFamily: fontSemi, color: colors.warning }}>{quiet}</T>
          </View>
        )}
        {missed.length > 0 && (
          <View style={[s.list, { alignSelf: 'stretch', marginTop: 16, paddingVertical: 12, backgroundColor: colors.warningSoft }]}>
            <T style={{ fontFamily: fontSemi, color: colors.warning }}>{`${plural(missed.length, 'person did', 'people did')} not get every day`}</T>
            {missed.slice(0, SHOWN).map((x) => <T key={x.employee_id} style={{ paddingTop: 8 }}>{`${x.full_name}: ${giveWhy(x)}`}</T>)}
          </View>
        )}
        <View style={{ alignSelf: 'stretch', gap: 10, marginTop: 18 }}>
          <Button label="Back to People" onPress={() => router.back()} />
          <Button label="See the roster" kind="plain" onPress={() => router.replace('/roster')} />
        </View>
      </ScrollView>
    );
  }

  const list = (title: string, all: GivePerson[], tick: boolean) => all.length > 0 && (
    <View style={{ marginTop: 16 }}>
      <SectionLabel style={{ marginTop: 0 }}>{title}</SectionLabel>
      <View style={s.list}>
        {all.slice(0, SHOWN).map((x, i) => {
          const on = !out.has(x.employee_id);
          return (
            <Pressable key={x.employee_id} disabled={!tick} accessibilityRole={tick ? 'checkbox' : undefined} accessibilityState={tick ? { checked: on } : undefined}
              onPress={() => setOut((o) => { const n = new Set(o); if (n.has(x.employee_id)) n.delete(x.employee_id); else n.add(x.employee_id); return n; })}
              style={[s.row, i === 0 && { borderTopWidth: 0 }]}>
              {tick ? <Tick on={on} /> : null}
              <Avatar name={x.full_name} size={38} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <T style={{ fontFamily: fontSemi }}>{x.full_name}</T>
                <T style={{ fontSize: 13, color: x.failed.length ? colors.warning : colors.textSecondary }}>
                  {tick ? (x.failed.length ? `${x.given.length} of ${sorted.length} days. ${giveWhy(x)}` : x.moved ? `${x.job}, moved here from another duty` : x.job) : giveWhy(x)}
                </T>
              </View>
            </Pressable>
          );
        })}
        {all.length > SHOWN && <T style={{ color: colors.textSecondary, paddingVertical: 12 }}>{`And ${(all.length - SHOWN).toLocaleString('en-US')} more.`}</T>}
      </View>
    </View>
  );
  const busyOnes = group('busy'), limitOnes = group('limit'), blockedOnes = group('blocked');

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[s.page, { paddingBottom: 24 }]}>
        <DarkTop style={{ marginHorizontal: -20, marginBottom: 14 }}><DarkTitle title="Give a duty" sub={`To ${plural(ids.length, 'person', 'people')} picked`} onBack={() => router.back()} /></DarkTop>
        <SectionLabel>Hotel</SectionLabel>
        <HotelPicker hotels={hotels} value={hotelId} onChange={(id) => { setHotelId(id); if (shift?.hotel_id) setShiftId(null); }} />

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 10 }}>
          <SectionLabel>Days</SectionLabel>
          <Pressable accessibilityRole="button" onPress={() => setDates(Array.from({ length: 7 }, (_, i) => addDays(today, i + 1)))} style={{ padding: 8 }}>
            <T style={{ fontFamily: fontSemi, color: colors.main }}>Next 7 days</T>
          </Pressable>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {days14.map((d) => <Chip key={d} label={dayLabel(d, today)} on={dates.includes(d)} onPress={() => toggleDay(d)} />)}
        </ScrollView>

        <SectionLabel style={{ marginTop: 16 }}>Shift</SectionLabel>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {hotelShifts.map((x) => <Chip key={x.id} label={`${x.name} ${hhmm(x.start_time)}–${hhmm(x.end_time)}`} on={x.id === shiftId} onPress={() => setShiftId(x.id)} />)}
          <Chip label="Other times" on={shiftId === OWN} onPress={() => setShiftId(OWN)} />
        </View>
        {shiftId === OWN && (
          <View style={{ marginTop: 14 }}>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}><Input label="Starts" value={own.start} onChangeText={(v) => setOwn({ ...own, start: v })} onBlur={() => start && setOwn({ ...own, start })} placeholder="07:00" keyboardType="numbers-and-punctuation" maxLength={5} /></View>
              <View style={{ flex: 1 }}><Input label="Ends" value={own.end} onChangeText={(v) => setOwn({ ...own, end: v })} onBlur={() => end && setOwn({ ...own, end })} placeholder="16:00" keyboardType="numbers-and-punctuation" maxLength={5} /></View>
              <View style={{ flex: 1 }}><Input label="Break, min" value={own.brk} onChangeText={(v) => setOwn({ ...own, brk: v })} placeholder="60" keyboardType="number-pad" maxLength={3} /></View>
            </View>
            {!work && <T style={{ color: colors.warning }}>Write the times like 07:30 and 16:00, and a break of 0 to 180 minutes.</T>}
            {work && end! < start! && <T style={{ color: colors.textSecondary }}>It ends the next day.</T>}
          </View>
        )}
        {needs.length > 0 && <T style={{ color: colors.textSecondary, marginTop: 10 }}>{`Empty places here: ${needs.map(([job, n]) => `${n} ${job}`).join(', ')}.`}</T>}
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: details }} onPress={() => setDetails(!details)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, marginTop: 8, alignSelf: 'flex-start' }}>
          <Ionicons name={details ? 'chevron-down' : 'chevron-forward'} size={18} color={colors.main} />
          <T style={{ fontFamily: fontSemi, color: colors.main }}>Pickup, area and uniform</T>
        </Pressable>
        {details && (
          <View style={{ marginTop: 6 }}>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}><Input label="Pickup time" value={more.pickup_time} onChangeText={(v) => setMore({ ...more, pickup_time: v })} onBlur={() => { const t = readTime(more.pickup_time); if (t) setMore({ ...more, pickup_time: t }); }} placeholder="06:15" keyboardType="numbers-and-punctuation" /></View>
              <View style={{ flex: 2 }}><Input label="Pickup place" value={more.pickup_place} onChangeText={(v) => setMore({ ...more, pickup_place: v })} placeholder="Camp gate" /></View>
            </View>
            <Input label="Area" value={more.area} onChangeText={(v) => setMore({ ...more, area: v })} placeholder="Floors 8 to 11" />
            <Input label="Uniform" value={more.uniform} onChangeText={(v) => setMore({ ...more, uniform: v })} placeholder="Grey tunic, badge" />
          </View>
        )}

        <Message error={error} />
        {ready && plan ? (
          <>
            {movable > 0 || move ? (
              <Pressable accessibilityRole="switch" accessibilityState={{ checked: move }} onPress={() => setMove(!move)} style={s.option}>
                <View style={{ flex: 1 }}>
                  <T style={{ fontFamily: fontSemi }}>{`Move the ${plural(movable, 'person', 'people')} who already work${movable === 1 ? 's' : ''} then`}</T>
                  <T style={{ fontSize: 13.5, color: colors.textSecondary }}>Their other duty changes to this one, and their old place becomes empty.</T>
                </View>
                <Switch value={move} onValueChange={setMove} trackColor={{ true: colors.main, false: colors.disabled }} thumbColor={move ? colors.highlight : '#fff'} accessibilityLabel="Move people who already work then" />
              </Pressable>
            ) : null}
            {limited > 0 || reason ? (
              <View style={{ marginTop: 14 }}>
                <T style={{ color: colors.warning, marginBottom: 8 }}>{limited ? `${plural(limited, 'person', 'people')} would go over a limit on hours or days off.` : 'Your reason is kept in the change history.'}</T>
                {profile?.role === 'owner' ? <Input label="To give it anyway, write why" value={reason} onChangeText={setReason} />
                  : <T style={{ color: colors.textSecondary }}>Only the owner can go over a limit, with a written reason.</T>}
              </View>
            ) : null}
            {list(`Already working (${busyOnes.length})`, busyOnes, false)}
            {list(`Over a limit (${limitOnes.length})`, limitOnes, false)}
            {list(`Cannot take it (${blockedOnes.length})`, blockedOnes, false)}
            {list(`Can take it (${readyOnes.length})`, readyOnes, true)}
          </>
        ) : null}
      </ScrollView>
      <View style={[s.bar, { paddingBottom: pad.paddingBottom - 8 }]}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <T style={{ fontFamily: fontSemi, flex: 1 }}>
            {!ready ? (!hotelId ? 'Choose a hotel' : shiftId === OWN ? 'Check the times' : 'Choose a shift') : checked !== null || !plan ? `${busy ? 'Giving' : 'Checking'}, ${(checked ?? 0).toLocaleString('en-US')} of ${(busy ? going.length : ids.length).toLocaleString('en-US')}`
              : `${readyOnes.length.toLocaleString('en-US')} of ${ids.length.toLocaleString('en-US')} can take it`}
          </T>
          <T style={{ color: colors.textSecondary, marginRight: 8 }}>Send now</T>
          <Switch value={send} onValueChange={setSend} trackColor={{ true: colors.main, false: colors.disabled }} thumbColor={send ? colors.highlight : '#fff'} accessibilityLabel="Send to staff now" />
        </View>
        {ready && plan && checked === null && duties === 0 && !move && movable > 0
          ? <Button label={movable === 1 ? 'Already works then. Move here' : `${movable.toLocaleString('en-US')} already work then. Move here`} onPress={() => setMove(true)} />
          : <Button label={!ready || !plan ? 'Give the duty' : duties === 0 ? 'Nobody to give it to' : `Give ${plural(duties, 'duty', 'duties')}`} disabled={!ready || !plan || checked !== null || duties === 0} busy={busy} onPress={give} />}
      </View>
    </View>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress} style={[s.chip, on && { backgroundColor: colors.main, borderColor: colors.main }]}>
      <T style={{ fontFamily: fontSemi, color: on ? '#fff' : colors.text }}>{label}</T>
    </Pressable>
  );
}

const s = StyleSheet.create({
  page: { paddingHorizontal: 20 },
  chip: { minHeight: 44, paddingHorizontal: 14, borderRadius: 14, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, justifyContent: 'center' },
  list: { backgroundColor: colors.card, borderRadius: 22, paddingHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.line },
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.card, borderRadius: 22, padding: 16, marginTop: 16 },
  bar: { backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 16, paddingTop: 12 },
  doneMark: { width: 92, height: 92, borderRadius: 30, backgroundColor: colors.main, alignItems: 'center', justifyContent: 'center' },
});
