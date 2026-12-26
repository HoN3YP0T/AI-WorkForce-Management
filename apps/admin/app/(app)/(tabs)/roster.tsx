import { attendanceDay, openPosts, prepareWeek, rosterBoard, sendRoster, sendRosterAll, type AttendanceRow, type OpenPost, type RosterBoardRow } from '@workforce/api';
import { Avatar, DarkTitle, DarkTop, IconButton, ListCard, Message, SearchBox, Sheet, SmallButton, T, fontHead, fontSemi, onDark, supabase, useAuth } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, addDays, dubaiTime, dubaiToday, isoWeekday, minutesText, rangeText, weekStart } from '@workforce/validation';
import { router, useFocusEffect, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

const n = (x: number) => x.toLocaleString('en-US');

/** Roster: every hotel for a day first, the ones with empty places on top. Tap a hotel for its people. */
export default function Roster() {
  const { profile } = useAuth();
  const focused = useIsFocused();
  const params = useLocalSearchParams<{ hotel?: string; date?: string }>();
  const plans = profile?.role === 'owner' || profile?.role === 'operations';
  const [date, setDate] = useState(params.date ?? dubaiToday());
  const [hotelId, setHotelId] = useState<string | null>(params.hotel ?? null);
  const [board, setBoard] = useState<RosterBoardRow[] | null>(null);
  const [day, setDay] = useState<{ open: OpenPost[]; rows: AttendanceRow[] } | null>(null);
  const [search, setSearch] = useState('');
  const [sending, setSending] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const week = weekStart(date);
  const today = dubaiToday();
  const i = isoWeekday(date) - 1;

  // Opened from Today with a day or a hotel already chosen.
  useEffect(() => { if (params.date) setDate(params.date); setHotelId(params.hotel ?? null); }, [params.date, params.hotel]);

  const load = useCallback(async () => {
    try {
      const b = await rosterBoard(supabase(), week);
      setBoard(b);
      setError(null);
      if (b.length === 1) setHotelId(b[0]!.hotel_id); // a supervisor with one hotel goes straight to it
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [week]);
  const loadDay = useCallback(async () => {
    if (!hotelId) return;
    try {
      const [o, r] = await Promise.all([openPosts(supabase(), date, date, hotelId), attendanceDay(supabase(), hotelId, date)]);
      setDay({ open: o.filter((x) => x.missing > 0), rows: r });
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [hotelId, date]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useFocusEffect(useCallback(() => { setDay(null); loadDay(); }, [loadDay]));

  const hotel = board?.find((h) => h.hotel_id === hotelId);
  const scope = useMemo(() => (hotel ? [hotel] : board ?? []), [hotel, board]);
  const missing = Array.from({ length: 7 }, (_, d) => scope.reduce((a, h) => a + (h.missing[d] ?? 0), 0));
  const needed = Array.from({ length: 7 }, (_, d) => scope.reduce((a, h) => a + (h.needed[d] ?? 0), 0));
  const drafts = scope.reduce((a, h) => a + h.drafts, 0);
  const list = useMemo(() => (board ?? []).filter((h) => `${h.hotel_name} ${h.hotel_short}`.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => (b.missing[i] ?? 0) - (a.missing[i] ?? 0) || a.hotel_name.localeCompare(b.hotel_name)), [board, search, i]);
  const groups = useMemo(() => {
    const by = new Map<string, AttendanceRow[]>();
    for (const r of day?.rows ?? []) { const k = `${dubaiTime(r.starts_at)} – ${dubaiTime(r.ends_at)}`; by.set(k, [...(by.get(k) ?? []), r]); }
    return [...by.entries()];
  }, [day]);

  const prepare = async () => {
    setPreparing(true); setMore(false); setError(null); setOk(null);
    try {
      const r = await prepareWeek(supabase(), week);
      setOk(`This week is ready: ${n(r.drafts)} shifts planned, ${n(r.empty)} places still empty. Check it, then send it.`);
      await Promise.all([load(), loadDay()]);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setPreparing(false);
  };
  const send = async () => {
    setSending(true); setError(null);
    try {
      if (hotel) { const c = await sendRoster(supabase(), hotel.hotel_id, week); setOk(`${n(c)} duties sent at ${hotel.hotel_short}.`); }
      else { const r = await sendRosterAll(supabase(), week); setOk(`${n(r.duties)} duties sent to ${n(r.people)} people at ${r.hotels} hotels.`); }
      setAsking(false); await load(); await loadDay();
    } catch (e) { setAsking(false); setError(e instanceof Error ? e.message : String(e)); }
    setSending(false);
  };
  // Hotels nobody picked days for: without days there is nothing to fill.
  const noDays = week >= weekStart(today) ? scope.filter((h) => h.needed.every((x) => !x) && h.drafts + h.sent + h.seen === 0).length : 0;
  const back = hotelId && (board?.length ?? 0) > 1 ? () => { setHotelId(null); setDay(null); setOk(null); router.setParams({ hotel: undefined }); } : undefined;

  return (
    <>
      <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={{ paddingBottom: 28 }} keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await Promise.all([load(), loadDay()]); setRefreshing(false); }} />}>
        <DarkTop focused={focused}>
          <DarkTitle title={hotel ? hotel.hotel_name : 'Roster'} sub={rangeText(week, addDays(week, 6))} onBack={back}
            right={<View style={{ flexDirection: 'row', gap: 8 }}>
              <IconButton dark icon="chevron-back" label="Week before" onPress={() => setDate(addDays(date, -7))} />
              <IconButton dark icon="chevron-forward" label="Next week" onPress={() => setDate(addDays(date, 7))} />
            </View>} />
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 16 }}>
            {missing.map((m, k) => {
              const d = addDays(week, k);
              const on = d === date;
              return (
                <Pressable key={d} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${WEEKDAY_SHORT[k]} ${Number(d.slice(8))}, ${m ? `${m} empty` : 'full'}`} onPress={() => setDate(d)}
                  style={[s.day, { backgroundColor: on ? colors.highlight : onDark.fill }]}>
                  <T style={{ fontSize: 12.5, color: on ? colors.main : colors.heroText }}>{d === today ? 'Today' : WEEKDAY_SHORT[k]!}</T>
                  <T style={{ fontFamily: fontHead, fontSize: 18, color: on ? colors.main : '#FFFFFF' }}>{String(Number(d.slice(8)))}</T>
                  <T style={{ fontFamily: fontSemi, fontSize: 12, color: on ? colors.main : m ? onDark.warn : colors.heroText }}>{!board ? ' ' : needed[k] === 0 ? '–' : m ? `−${m}` : '✓'}</T>
                </Pressable>
              );
            })}
          </View>
          {!hotelId && (board?.length ?? 0) > 6 && <View style={{ flexDirection: 'row', marginTop: 14 }}><SearchBox dark value={search} onChange={setSearch} placeholder={`Find one of ${board!.length} hotels`} /></View>}
        </DarkTop>

        <View style={{ padding: 20, paddingTop: 16 }}>
          {plans && (
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 14 }}>
              <View style={{ flex: 1.3 }}>
                {drafts > 0 ? <SmallButton icon="send" label={`Send ${n(drafts)} drafts`} onPress={() => setAsking(true)} />
                  : <SmallButton kind="tint" icon="flash" label="Fill empty places" onPress={() => router.push({ pathname: '/fill-all', params: hotel ? { hotel: hotel.hotel_id, name: hotel.hotel_short } : {} })} />}
              </View>
              <View style={{ flex: 1 }}><SmallButton kind={drafts > 0 ? 'tint' : 'main'} label="Plan" icon="options-outline" onPress={() => setMore(true)} /></View>
            </View>
          )}
          {plans && !hotelId && board && week > today && drafts === 0 && missing.reduce((a, b) => a + b, 0) > 0 && (
            <View style={{ backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 16, marginBottom: 14 }}>
              <T style={{ fontFamily: fontSemi, fontSize: 17 }}>Let the program plan this week</T>
              <T style={{ color: colors.textSecondary, fontSize: 14.5, marginTop: 2, marginBottom: 12 }}>It copies the week before at every hotel, leaves out people on leave and fills the gaps. Nothing goes to staff until you send it.</T>
              <SmallButton icon="flash" label="Prepare this week" busy={preparing} onPress={prepare} />
            </View>
          )}
          {plans && noDays > 0 && (
            <View style={{ backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 16, marginBottom: 14 }}>
              <T style={{ fontFamily: fontSemi, fontSize: 17 }}>{hotel ? 'Nothing is planned here this week' : `${noDays} ${noDays === 1 ? 'hotel has' : 'hotels have'} nothing planned this week`}</T>
              <T style={{ color: colors.textSecondary, fontSize: 14.5, marginTop: 2, marginBottom: 12 }}>Send staff to a hotel and they show here.</T>
              <SmallButton icon="paper-plane-outline" label="Send staff" onPress={() => (hotel ? router.push({ pathname: '/send-hotel', params: { hotel: hotel.hotel_id, date: week > dubaiToday() ? week : addDays(dubaiToday(), 1) } }) : router.push('/send'))} />
            </View>
          )}
          <Message error={error} ok={ok} />
          {!board && !error && <ActivityIndicator color={colors.main} style={{ paddingVertical: 60 }} />}

          {!hotelId && list.map((h) => {
            const need = h.needed[i] ?? 0, miss = h.missing[i] ?? 0;
            return (
              <Pressable key={h.hotel_id} accessibilityRole="button" onPress={() => { setHotelId(h.hotel_id); setOk(null); }} style={s.hotel}>
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
                    <T style={{ fontFamily: fontSemi, fontSize: 16, flex: 1 }}>{h.hotel_name}</T>
                    <T style={{ fontFamily: fontSemi, fontSize: 15, color: miss ? colors.warning : colors.textSecondary }}>{need === 0 ? 'No places' : miss ? `${miss} empty` : 'Full'}</T>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 }}>
                    <View style={s.bar}><View style={{ height: 8, borderRadius: 4, width: `${need ? ((need - miss) / need) * 100 : 0}%`, backgroundColor: colors.main }} /></View>
                    <T style={{ fontSize: 13.5, color: colors.textSecondary }}>{`${need - miss} of ${need}`}</T>
                  </View>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
              </Pressable>
            );
          })}
          {!hotelId && board && list.length === 0 && <T style={{ color: colors.textSecondary }}>No hotel with that name.</T>}

          {hotelId && !day && !error && <ActivityIndicator color={colors.main} style={{ paddingVertical: 40 }} />}
          {hotelId && day?.open.map((o) => (
            <Pressable key={o.post_id} disabled={!plans} accessibilityRole="button" onPress={() => router.push({ pathname: '/fill', params: { post: o.post_id, date } })} style={s.empty}>
              <View style={s.count}><T style={{ fontFamily: fontHead, fontSize: 18, color: colors.warning }}>{String(o.missing)}</T></View>
              <View style={{ flex: 1 }}>
                <T style={{ fontFamily: fontSemi, fontSize: 16 }}>{`${o.department}, empty`}</T>
                <T style={{ color: colors.textSecondary, fontSize: 14.5 }}>{`${dubaiTime(o.starts_at)} to ${dubaiTime(o.ends_at)}`}</T>
              </View>
              {plans && <T style={{ fontFamily: fontSemi, color: colors.warning }}>Choose ›</T>}
            </Pressable>
          ))}
          {hotelId && groups.map(([time, rows]) => (
            <View key={time}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8, marginBottom: 8, paddingHorizontal: 4 }}>
                <T style={{ fontFamily: fontHead, fontSize: 17 }}>{time}</T><T style={{ color: colors.textSecondary, fontSize: 14.5 }}>{rows.length === 1 ? '1 person' : `${rows.length} people`}</T>
              </View>
              <ListCard>
                {rows.map((r, k) => {
                  const st = state(r);
                  return (
                    <Pressable key={r.duty_id} disabled={!plans} accessibilityRole="button" accessibilityHint="Change, give to someone else or cancel" onPress={() => router.push({ pathname: '/duty-edit', params: { id: r.duty_id } })}
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 11, borderTopWidth: k ? 1 : 0, borderTopColor: colors.quiet }}>
                      <Avatar name={r.full_name} size={40} />
                      <View style={{ flex: 1 }}>
                        <T style={{ fontFamily: fontSemi, fontSize: 15.5 }}>{r.full_name}</T>
                        <T style={{ color: colors.textSecondary, fontSize: 13.5 }}>{r.job_role}</T>
                      </View>
                      <T style={{ fontFamily: fontSemi, fontSize: 13.5, color: st.warn ? colors.warning : st.quiet ? colors.textSecondary : colors.main }}>{st.text}</T>
                    </Pressable>
                  );
                })}
              </ListCard>
            </View>
          ))}
          {hotelId && day && day.rows.length === 0 && day.open.length === 0 && <T style={{ color: colors.textSecondary }}>No duties sent for this day.</T>}
        </View>
      </ScrollView>
      <Sheet open={asking} onClose={() => setAsking(false)} title={`Send ${n(drafts)} duties?`} sub={`${hotel ? hotel.hotel_name : 'Every hotel'}, ${rangeText(week, addDays(week, 6))}. Each person gets one alert.`}>
        <SmallButton label="Send to staff" busy={sending} onPress={send} />
      </Sheet>
      <Sheet open={more} onClose={() => setMore(false)} title="Plan" sub={hotel ? hotel.hotel_name : 'Every hotel'}>
        <ListCard>
          {[
            { icon: 'calendar-outline' as const, label: 'Weekly schedule', note: 'Pick the days each hotel needs staff', go: () => router.push({ pathname: '/schedule', params: hotel ? { week, hotel: hotel.hotel_id } : { week } }) },
            ...(week > today ? [{ icon: 'sparkles' as const, label: 'Prepare this week', note: 'Every hotel: copies the week before for the picked days and fills the gaps', go: prepare }] : []),
            { icon: 'flash' as const, label: 'Fill empty places', note: 'The best free people, you check first', go: () => router.push({ pathname: '/fill-all', params: hotel ? { hotel: hotel.hotel_id, name: hotel.hotel_short } : {} }) },
            { icon: 'copy-outline' as const, label: 'Copy last week', note: 'Every hotel at once, as drafts', go: () => router.push('/copy-week') },
            { icon: 'mail-open-outline' as const, label: 'Read a hotel’s message', note: 'Paste it, and the people are ready', go: () => router.push('/hotel-message') },
            { icon: 'people-outline' as const, label: 'Staff a hotel', note: 'Set how many of each job, then pick people', go: () => router.push({ pathname: '/staff-hotel', params: hotel ? { hotel: hotel.hotel_id } : {} }) },
            { icon: 'add-outline' as const, label: 'Give one duty', note: 'One person, one hotel, any day', go: () => router.push('/give-duty') },
          ].map((x, k) => (
            <Pressable key={x.label} accessibilityRole="button" onPress={() => { setMore(false); x.go(); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14, borderTopWidth: k ? 1 : 0, borderTopColor: colors.quiet }}>
              <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' }}><Ionicons name={x.icon} size={20} color={colors.main} /></View>
              <View style={{ flex: 1 }}><T style={{ fontFamily: fontSemi }}>{x.label}</T><T style={{ color: colors.textSecondary, fontSize: 14 }}>{x.note}</T></View>
            </Pressable>
          ))}
        </ListCard>
      </Sheet>
    </>
  );
}

function state(r: AttendanceRow): { text: string; warn?: boolean; quiet?: boolean } {
  const now = Date.now();
  if (r.clock_in_at) {
    const out = r.clock_out_at ? `, out ${dubaiTime(r.clock_out_at)}` : '';
    return r.state === 'late' ? { text: `${minutesText(r.late_minutes ?? 0)} late${out}`, warn: true } : { text: `In ${dubaiTime(r.clock_in_at)}${out}` };
  }
  if (new Date(r.starts_at).getTime() > now) return { text: 'Starts later', quiet: true };
  return { text: new Date(r.ends_at).getTime() < now ? 'Absent' : 'Not arrived', warn: true };
}

const s = StyleSheet.create({
  day: { width: '13.2%', borderRadius: 18, alignItems: 'center', paddingVertical: 8, gap: 1 },
  hotel: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.card, borderRadius: 20, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 16, paddingVertical: 13, marginBottom: 8 },
  bar: { flex: 1, height: 8, borderRadius: 4, backgroundColor: colors.warningSoft, overflow: 'hidden' },
  empty: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: colors.warningSoft, borderRadius: 20, padding: 12, paddingRight: 16, marginBottom: 8 },
  count: { width: 46, height: 46, borderRadius: 15, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
});
