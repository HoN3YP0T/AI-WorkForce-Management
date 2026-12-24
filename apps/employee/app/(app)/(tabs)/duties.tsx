import { myDuties, type MyDuty } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Button, Hero, Loading, Message, T, fontHead, fontSemi, supabase, usePagePadding } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, addDays, dubaiTime, dubaiToday, isoWeekday, rangeText, weekStart } from '@workforce/validation';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

const t = strings('en');
const workMins = (d: MyDuty) => (new Date(d.ends_at).getTime() - new Date(d.starts_at).getTime()) / 60000 - d.break_minutes;

export default function Duties() {
  const pad = usePagePadding();
  const today = dubaiToday();
  const [week, setWeek] = useState(weekStart(today));
  const [day, setDay] = useState<string | null>(null);
  const [duties, setDuties] = useState<MyDuty[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));

  const load = useCallback(async () => {
    try {
      setDuties(await myDuties(supabase(), week, addDays(week, 6)));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [week]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (!duties && !error) return <Loading />;
  const hours = Math.round((duties ?? []).reduce((a, d) => a + workMins(d), 0) / 60);
  const shown = (duties ?? []).filter((d) => !day || d.work_date === day);

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={[s.page, { paddingTop: pad.paddingTop }]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: 16 }}>
        <View>
          <T style={s.label}>{rangeText(week, addDays(week, 6))}</T>
          <T style={s.title}>{t.myDuties}</T>
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Week before" onPress={() => { setDay(null); setWeek(addDays(week, -7)); }} style={s.arrow}><Ionicons name="chevron-back" size={20} color={colors.text} /></Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Next week" onPress={() => { setDay(null); setWeek(addDays(week, 7)); }} style={s.arrow}><Ionicons name="chevron-forward" size={20} color={colors.text} /></Pressable>
        </View>
      </View>
      <Hero style={{ flexDirection: 'row', paddingVertical: 18 }}>
        {[[String((duties ?? []).length), 'duties'], [`${hours} h`, 'planned'], [String(7 - new Set((duties ?? []).map((d) => d.work_date)).size), 'days off']].map(([n, l], i) => (
          <View key={l} style={[{ flex: 1, paddingLeft: i ? 16 : 0 }, i ? { borderLeftWidth: 1, borderLeftColor: 'rgba(255,255,255,0.16)' } : null]}>
            <T style={{ fontFamily: fontHead, fontSize: 24, color: colors.highlight }}>{n}</T>
            <T style={{ color: colors.heroText, fontSize: 13 }}>{l}</T>
          </View>
        ))}
      </Hero>
      <View style={s.days}>
        {days.map((d) => {
          const has = duties?.some((x) => x.work_date === d);
          const on = day ? d === day : d === today;
          return (
            <Pressable key={d} accessibilityRole="button" accessibilityState={{ selected: on }}
              accessibilityLabel={`${WEEKDAY_SHORT[isoWeekday(d) - 1]} ${Number(d.slice(8))}${has ? '' : ', ' + t.off}`}
              onPress={() => setDay(day === d ? null : d)}
              style={[s.day, has && { backgroundColor: colors.card, borderColor: colors.line }, on && { backgroundColor: colors.main, borderColor: colors.main }]}>
              <T style={on ? [s.dayLetter, { color: colors.heroText }] : s.dayLetter}>{WEEKDAY_SHORT[isoWeekday(d) - 1]![0]!}</T>
              <T style={on ? [s.dayNum, { color: colors.highlight }] : s.dayNum}>{String(Number(d.slice(8)))}</T>
              <View style={{ width: 5, height: 5, borderRadius: 3, marginTop: 3, backgroundColor: has ? (on ? colors.highlight : colors.main) : 'transparent' }} />
            </Pressable>
          );
        })}
      </View>
      <Message error={error} />
      {shown.map((d) => (
        <Pressable key={d.id} onPress={() => router.push(`/duty/${d.id}`)} style={s.card} accessibilityRole="button">
          <View style={[s.date, d.work_date === today ? { backgroundColor: colors.main } : null]}>
            <T style={{ fontSize: 12, fontFamily: fontSemi, color: d.work_date === today ? colors.heroText : colors.textSecondary }}>{d.work_date === today ? t.today : WEEKDAY_SHORT[isoWeekday(d.work_date) - 1]!}</T>
            <T style={{ fontFamily: fontHead, fontSize: 20, color: d.work_date === today ? colors.highlight : colors.text }}>{String(Number(d.work_date.slice(8)))}</T>
          </View>
          <View style={{ flex: 1 }}>
            <T style={{ fontFamily: fontSemi, fontSize: 17 }}>{`${dubaiTime(d.starts_at)} – ${dubaiTime(d.ends_at)}`}</T>
            <T style={{ fontSize: 15, marginTop: 2 }}>{d.hotel_name}</T>
            <T style={{ color: colors.textSecondary, marginTop: 2 }}>{[d.department, d.area_note?.toLowerCase()].filter(Boolean).join(', ')}</T>
            {d.status === 'sent' && d.change_summary ? (
              <T style={{ color: colors.warning, fontWeight: '600', marginTop: 4 }}>{`⚠ ${t.changed}: ${d.change_summary}`}</T>
            ) : d.is_new_hotel ? (
              <T style={{ color: colors.warning, fontWeight: '600', marginTop: 4 }}>{`${t.newHotel}.${d.pickup_time ? ` ${t.pickup} ${d.pickup_time}` : ''}`}</T>
            ) : null}
          </View>
        </Pressable>
      ))}
      {shown.length === 0 && <T style={{ color: colors.textSecondary, marginTop: 12 }}>{day ? t.off : t.noDuty}</T>}
      <Button label={t.extraShifts} kind="highlight" onPress={() => router.push('/extra-shifts')} />
      <Button label={t.askToSwap} kind="plain" onPress={() => router.push('/swap')} />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  page: { padding: 20, paddingBottom: 32, backgroundColor: colors.background, flexGrow: 1 },
  title: { fontFamily: fontHead, fontSize: 30, letterSpacing: -0.6, marginTop: 4 },
  label: { fontSize: 12, fontWeight: '700', letterSpacing: 0.8, textTransform: 'uppercase', color: colors.textSecondary },
  days: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 14 },
  day: { width: 44, height: 66, borderRadius: 18, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'transparent' },
  dayLetter: { fontSize: 13, color: colors.textSecondary },
  dayNum: { fontFamily: fontHead, fontSize: 18, color: colors.text },
  card: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 14, marginBottom: 10, minHeight: 48 },
  date: { width: 54, height: 58, borderRadius: 16, backgroundColor: colors.quiet, alignItems: 'center', justifyContent: 'center' },
  arrow: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
});
