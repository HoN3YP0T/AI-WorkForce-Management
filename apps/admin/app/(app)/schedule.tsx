import {
  ScheduleBoard, dayEmpty, dayGiven, dayNeed, dayOn, dayText, lineOver, listJobRoles, listShifts, weekOn,
  type JobRole, type ScheduleHotel, type ShiftTemplate,
} from '@workforce/api';
import { DarkTitle, DarkTop, IconButton, SearchBox, Segments, Sheet, SmallButton, T, Tick, fontHead, fontSemi, supabase, useAuth } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, addDays, dubaiToday, longDay, rangeText, weekStart } from '@workforce/validation';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { memo, useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Chips } from '../../lib/chips';

const DAYS = [0, 1, 2, 3, 4, 5, 6];
const n = (x: number) => x.toLocaleString('en-US');
type Show = 'all' | 'on' | 'off';
type Question = { title: string; text: string; yes: string; go: () => void };

/** The weekly schedule: tap the days each hotel needs staff. Every week can be different. */
export default function Schedule() {
  const params = useLocalSearchParams<{ week?: string; hotel?: string }>();
  const { profile } = useAuth();
  const insets = useSafeAreaInsets();
  const edit = profile?.role === 'owner' || profile?.role === 'operations';
  const [week, setWeek] = useState(() => weekStart(params.week ?? dubaiToday()));
  const [board] = useState(() => new ScheduleBoard(supabase(), week));
  const s = useSyncExternalStore(board.subscribe, board.get, board.get);
  const [search, setSearch] = useState('');
  const [show, setShow] = useState<Show>('all');
  const [list, setList] = useState<Set<string> | null>(null);
  const [open, setOpen] = useState<{ id: string; day: number | null } | null>(params.hotel ? { id: params.hotel, day: null } : null);
  const [ask, setAsk] = useState<Question | null>(null);
  const [copying, setCopying] = useState(false);
  const thisWeek = weekStart(dubaiToday());

  useFocusEffect(useCallback(() => { board.open(week); }, [board, week]));
  const go = (w: string) => { setShow('all'); setList(null); setWeek(w); };
  // The filter keeps its hotels while days are tapped, so a card never jumps away under the finger.
  const filter = (to: Show) => { setShow(to); setList(to === 'all' ? null : new Set((s.hotels ?? []).filter((h) => weekOn(h) === (to === 'on')).map((h) => h.id))); };
  const text = search.trim().toLowerCase();
  const hotels = (s.hotels ?? []).filter((h) => (!list || list.has(h.id)) && `${h.name} ${h.short}`.toLowerCase().includes(text));
  const on = (s.hotels ?? []).filter(weekOn).length;
  const toFind = s.hotels ? board.toFind() : 0;
  const now = s.hotels?.find((h) => h.id === open?.id);

  const press = useCallback((id: string, i: number) => {
    const h = board.get().hotels!.find((x) => x.id === id)!;
    if (!dayOn(h, i)) { if (!board.turnOn(id, i)) setOpen({ id, day: i }); return; }
    const given = dayGiven(h, i), told = h.told[i]!;
    if (!given) { board.turnOff(id, i); return; }
    setAsk({
      title: `Nobody needed on ${longDay(board.date(i))}?`, yes: told ? 'Cancel and tell them' : 'Remove them', go: () => board.turnOff(id, i),
      text: told ? `${n(told)} ${told === 1 ? 'person already has' : 'people already have'} a duty at ${h.name} that day. ${told === 1 ? 'It is cancelled and the person gets' : 'They are cancelled and each person gets'} an alert.`
        : `${n(given)} ${given === 1 ? 'shift' : 'shifts'} at ${h.name} that day ${given === 1 ? 'is' : 'are'} not sent yet and will be removed.`,
    });
  }, [board]);
  const openCard = useCallback((id: string) => setOpen({ id, day: null }), []);

  const top = (
    <View>
      <DarkTop>
        <DarkTitle title="Weekly schedule" sub={`${rangeText(week, addDays(week, 6))}${week === thisWeek ? ', this week' : week === addDays(thisWeek, 7) ? ', next week' : ''}`} onBack={() => router.back()}
          right={<View style={{ flexDirection: 'row', gap: 8 }}>
            <IconButton dark icon="chevron-back" label="Week before" onPress={() => go(addDays(week, -7))} />
            <IconButton dark icon="chevron-forward" label="Next week" onPress={() => go(addDays(week, 7))} />
          </View>} />
        <View style={{ flexDirection: 'row', marginTop: 16 }}><SearchBox dark value={search} onChange={setSearch} placeholder="Find a hotel" /></View>
        {s.hotels && <View style={{ marginTop: 12 }}><Segments dark value={show} onChange={filter} options={[{ value: 'all', label: `All ${s.hotels.length}` }, { value: 'on', label: `With days ${on}` }, { value: 'off', label: `No days yet ${s.hotels.length - on}` }]} /></View>}
      </DarkTop>
      <View style={{ paddingHorizontal: 20, paddingTop: 14, paddingBottom: 4 }}>
        <T style={{ color: colors.textSecondary, fontSize: 14.5, marginBottom: 10 }}>{edit ? 'Tap a day to add or remove it. Tap the hotel’s name to change how many people come.' : 'The days each hotel needs staff, and how many.'}</T>
        {edit && week >= thisWeek && s.hotels && <SmallButton kind="tint" icon="copy-outline" label="Copy last week’s days" busy={copying} onPress={async () => { setCopying(true); await board.copyLast(); go(week); setCopying(false); }} />}
        {!s.hotels && !s.error && <ActivityIndicator color={colors.main} style={{ paddingVertical: 60 }} />}
      </View>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <FlatList data={hotels} keyExtractor={(h) => h.id} ListHeaderComponent={top} keyboardShouldPersistTaps="handled" initialNumToRender={8} windowSize={7}
        contentContainerStyle={{ paddingBottom: insets.bottom + 170 }}
        renderItem={({ item }) => <HotelCard h={item} week={week} edit={edit} onDay={press} onOpen={openCard} />}
        ListEmptyComponent={s.hotels ? <T style={{ color: colors.textSecondary, paddingHorizontal: 20, paddingTop: 10 }}>{text ? 'No hotel with that name here.' : show === 'off' ? 'Every hotel has days this week.' : 'No hotel has days this week yet.'}</T> : undefined} />

      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }} pointerEvents="box-none">
        {(s.done || s.error) && !open && (
          <View style={st.said}>
            <T style={{ flex: 1, fontSize: 14.5, color: s.error ? colors.warning : colors.text }}>{s.error ?? s.done!.text}</T>
            {s.done?.undo && <SmallButton kind="tint" label="Undo" onPress={s.done.undo} />}
            <Pressable accessibilityRole="button" accessibilityLabel="Close message" hitSlop={10} onPress={board.close}><Ionicons name="close" size={20} color={colors.textSecondary} /></Pressable>
          </View>
        )}
        {edit && toFind > 0 && (
          <View style={[st.bar, { paddingBottom: insets.bottom + 16 }]}>
            <Pressable accessibilityRole="button" onPress={() => { const x = board.span(); router.push({ pathname: '/fill-all', params: { from: x.from, days: String(x.days) } }); }} style={st.find}>
              <T style={{ fontFamily: fontHead, fontSize: 17, color: '#FFFFFF' }}>{`Find people for ${n(toFind)} ${toFind === 1 ? 'place' : 'places'}`}</T>
            </Pressable>
          </View>
        )}
      </View>

      <Sheet open={!!open && !!now} onClose={() => { setOpen(null); board.close(); }} title={now?.name ?? ''} sub={s.saving ? 'Saving…' : rangeText(week, addDays(week, 6))}>
        {now && <Numbers key={`${now.id}${week}`} h={now} board={board} edit={edit} first={open?.day ?? null} error={s.error} close={() => setOpen(null)} />}
      </Sheet>
      <Sheet open={!!ask} onClose={() => setAsk(null)} title={ask?.title ?? ''} sub={ask?.text}>
        <View style={{ gap: 10 }}>
          <SmallButton label={ask?.yes ?? ''} onPress={() => { ask?.go(); setAsk(null); }} />
          <SmallButton kind="quiet" label="Keep the day" onPress={() => setAsk(null)} />
        </View>
      </Sheet>
    </View>
  );
}

const HotelCard = memo(function HotelCard({ h, week, edit, onDay, onOpen }: { h: ScheduleHotel; week: string; edit: boolean; onDay: (id: string, i: number) => void; onOpen: (id: string) => void }) {
  const today = dubaiToday();
  const empty = DAYS.reduce((a, i) => a + dayEmpty(h, i, addDays(week, i)), 0);
  return (
    <View style={st.card}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${h.name}. Change the numbers`} onPress={() => onOpen(h.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 12 }}>
        <View style={{ flex: 1 }}>
          <T style={{ fontFamily: fontSemi, fontSize: 16.5 }}>{h.name}</T>
          <T style={{ color: colors.textSecondary, fontSize: 13.5, marginTop: 1 }}>{[h.fixed_week ? 'Same every week' : '', dayText(h)].filter(Boolean).join('. ') || 'No days yet'}</T>
        </View>
        {empty > 0 && <T style={{ fontFamily: fontSemi, fontSize: 13.5, color: colors.warning }}>{`${empty} to find`}</T>}
        <Ionicons name="options-outline" size={19} color={colors.main} />
      </Pressable>
      <View style={{ flexDirection: 'row', gap: 5 }}>
        {DAYS.map((i) => {
          const date = addDays(week, i), over = date < today, on = dayOn(h, i), miss = dayEmpty(h, i, date), need = dayNeed(h, i) || dayGiven(h, i);
          return (
            <Pressable key={i} disabled={!edit || over} accessibilityRole="button" accessibilityState={{ selected: on, disabled: !edit || over }} onPress={() => onDay(h.id, i)}
              accessibilityLabel={`${h.short}, ${longDay(date)}: ${on ? `${need} needed${miss ? `, ${miss} to find` : ''}` : 'nobody needed'}`}
              style={[st.day, on ? { backgroundColor: over ? colors.quiet : colors.main, borderColor: 'transparent' } : over ? { borderColor: 'transparent' } : null]}>
              <T style={{ fontSize: 11.5, lineHeight: 15, color: on && !over ? '#FFFFFF' : colors.textSecondary }}>{WEEKDAY_SHORT[i]!}</T>
              <T style={{ fontFamily: fontHead, fontSize: 16, lineHeight: 21, color: on && !over ? '#FFFFFF' : colors.textSecondary }}>{on ? String(need) : over ? '–' : '+'}</T>
              <View style={{ width: 6, height: 6, borderRadius: 3, marginTop: 1, backgroundColor: on && miss ? '#FFB59F' : 'transparent' }} />
            </Pressable>
          );
        })}
      </View>
    </View>
  );
});

function Stepper({ value, label, onChange, disabled }: { value: number; label: string; onChange: (n: number) => void; disabled?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={`One less ${label}`} disabled={disabled || value <= 0} onPress={() => onChange(value - 1)} style={[st.step, { opacity: disabled || value <= 0 ? 0.4 : 1 }]}><Ionicons name="remove" size={20} color={colors.main} /></Pressable>
      <T style={{ fontFamily: fontHead, fontSize: 19, minWidth: 36, textAlign: 'center', color: value ? colors.text : colors.textSecondary }}>{String(value)}</T>
      <Pressable accessibilityRole="button" accessibilityLabel={`One more ${label}`} disabled={disabled || value >= 200} onPress={() => onChange(value + 1)} style={[st.step, { opacity: disabled ? 0.4 : 1 }]}><Ionicons name="add" size={20} color={colors.main} /></Pressable>
    </View>
  );
}

/** One hotel: how many of each job on a day, more staff, and if the week repeats. */
function Numbers({ h, board, edit, first, error, close }: { h: ScheduleHotel; board: ScheduleBoard; edit: boolean; first: number | null; error: string | null; close: () => void }) {
  const left = DAYS.filter((i) => !board.over(i));
  const [day, setDay] = useState<number>(first ?? left.find((i) => dayNeed(h, i) > 0) ?? left[0] ?? 6);
  const [adding, setAdding] = useState(first !== null || !h.lines.length);
  const [jobs, setJobs] = useState<JobRole[]>([]);
  const [shifts, setShifts] = useState<ShiftTemplate[]>([]);
  const [job, setJob] = useState<string | null>(null);
  const [shift, setShift] = useState<string | null>(null);
  const [many, setMany] = useState(1);
  const [days, setDays] = useState<number[]>([day]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { Promise.all([listJobRoles(supabase()), listShifts(supabase())]).then(([j, x]) => { setJobs(j); setShifts(x.filter((y) => !y.hotel_id || y.hotel_id === h.id)); }).catch(() => {}); }, [h.id]);
  const chip = (i: number) => ({ value: i, label: `${WEEKDAY_SHORT[i]} ${Number(board.date(i).slice(8))}` });
  const over = board.over(day);
  const same = left.filter((i) => i !== day && dayNeed(h, i) > 0);
  return (
    <View>
      {error ? <T style={{ color: colors.warning, marginBottom: 10 }}>{error}</T> : null}
      {h.lines.length > 0 && (
        <>
          <View style={{ marginBottom: 14 }}><Segments value={day} onChange={(i) => { setDay(i); setDays([i]); }} options={DAYS.map(chip)} /></View>
          <View style={st.box}>
            {h.lines.map((l, k) => {
              const need = l.needed[day]!, given = l.given[day]!;
              return (
                <View key={l.post_id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: k ? 1 : 0, borderTopColor: colors.quiet }}>
                  <View style={{ flex: 1 }}>
                    <T style={{ fontFamily: fontSemi, fontSize: 15.5 }}>{l.job}</T>
                    <T style={{ color: colors.textSecondary, fontSize: 13.5 }}>{`${l.shift}, ${l.start} to ${l.end}`}</T>
                    {!over && (need > 0 || given > 0) && <T style={{ fontSize: 13, color: need === given ? colors.textSecondary : colors.warning }}>{given < need ? `${need - given} ${lineOver(l, board.date(day)) ? 'short' : 'to find'}` : given > need ? `${given - need} too many` : 'All set'}</T>}
                  </View>
                  <Stepper value={need} label={l.job} disabled={!edit || over} onChange={(x) => board.setNeed(h.id, l.post_id, day, x)} />
                </View>
              );
            })}
            {h.extra[day]! > 0 && <T style={{ color: colors.textSecondary, fontSize: 14, padding: 14, borderTopWidth: 1, borderTopColor: colors.quiet }}>{`${h.extra[day]} more ${h.extra[day] === 1 ? 'person is' : 'people are'} going there with their own times.`}</T>}
          </View>
          {edit && !over && same.length > 0 && dayNeed(h, day) > 0 && (
            <SmallButton kind="tint" icon="copy-outline" label={`Same numbers on ${same.map((i) => WEEKDAY_SHORT[i]).join(', ')}`} onPress={() => { for (const i of same) for (const l of h.lines) if (l.needed[i] !== l.needed[day]) board.setNeed(h.id, l.post_id, i, l.needed[day]!); }} />
          )}
        </>
      )}
      {edit && left.length > 0 && (adding ? (
        <View style={{ marginTop: 18 }}>
          <T style={{ fontFamily: fontSemi, fontSize: 17, marginBottom: 10 }}>{h.lines.length ? 'Add staff' : `Who does ${h.short} need?`}</T>
          <Chips label="Job" options={jobs.map((j) => ({ value: j.id, label: j.name }))} value={job} onChange={setJob} />
          <Chips label="Shift" options={shifts.map((x) => ({ value: x.id, label: `${x.name} ${x.start_time.slice(0, 5)}–${x.end_time.slice(0, 5)}` }))} value={shift} onChange={setShift} />
          <Chips label="Days" options={left.map(chip)} value={days} onChange={(i) => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i].sort())} />
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}><T style={{ fontFamily: fontSemi }}>How many</T><Stepper value={many} label="person" onChange={(x) => setMany(Math.max(1, x))} /></View>
          <SmallButton label={`Add ${many} on ${days.length} ${days.length === 1 ? 'day' : 'days'}`} busy={busy} disabled={!job || !shift || !days.length} onPress={async () => {
            setBusy(true);
            if (await board.add(h.id, { jobId: job!, shiftId: shift!, count: many, days })) { setMany(1); setDay(days[0]!); setAdding(false); }
            setBusy(false);
          }} />
        </View>
      ) : <View style={{ marginTop: 10 }}><SmallButton kind="quiet" icon="add" label="Add another job or shift" onPress={() => setAdding(true)} /></View>)}
      {edit && h.lines.length > 0 && (
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: h.fixed_week }} onPress={() => board.setFixed(h.id, !h.fixed_week)} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 16, marginTop: 8 }}>
          <Tick on={h.fixed_week} />
          <View style={{ flex: 1 }}><T style={{ fontFamily: fontSemi }}>Same days every week</T><T style={{ color: colors.textSecondary, fontSize: 14 }}>Off: only the days you pick for each week</T></View>
        </Pressable>
      )}
      <View style={{ gap: 10, marginTop: 6 }}>
        {edit && left.some((i) => dayEmpty(h, i, board.date(i))) && <SmallButton icon="flash" label={`Find people for ${h.short}`} onPress={() => { close(); const x = board.span(); router.push({ pathname: '/fill-all', params: { hotel: h.id, name: h.short, from: x.from, days: String(x.days) } }); }} />}
        <SmallButton kind="quiet" label="Open the roster" onPress={() => { close(); router.navigate({ pathname: '/roster', params: { hotel: h.id, date: board.date(day) } }); }} />
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 14, marginHorizontal: 20, marginTop: 10 },
  day: { flex: 1, minHeight: 56, borderRadius: 14, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.disabled, alignItems: 'center', justifyContent: 'center', paddingTop: 5, paddingBottom: 3 },
  box: { backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, overflow: 'hidden', marginBottom: 10 },
  step: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' },
  said: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 16, marginBottom: 10, padding: 14, borderRadius: 18, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, elevation: 6 },
  bar: { paddingHorizontal: 20, paddingTop: 14, backgroundColor: colors.card, borderTopLeftRadius: 28, borderTopRightRadius: 28, borderWidth: 1, borderColor: colors.line },
  find: { minHeight: 56, borderRadius: 18, backgroundColor: colors.main, alignItems: 'center', justifyContent: 'center' },
});
