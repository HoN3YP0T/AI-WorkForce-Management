import { confirmMyDuties, myDuties, type MyDuty } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { DarkTitle, DarkTop, IconButton, Loading, Message, SmallButton, T, fontHead, fontSemi, onDark, supabase } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, addDays, dubaiTime, dubaiToday, isoWeekday, rangeText, weekStart } from '@workforce/validation';
import { router, useFocusEffect, useIsFocused } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

const t = strings('en');
const workMins = (d: MyDuty) => (new Date(d.ends_at).getTime() - new Date(d.starts_at).getTime()) / 60000 - d.break_minutes;

export default function Duties() {
  const focused = useIsFocused();
  const [confirming, setConfirming] = useState(false);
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

  const unconfirmed = (duties ?? []).filter((d) => d.status === 'sent' && new Date(d.ends_at).getTime() > Date.now()).length;
  const most = Math.max(8 * 60, ...(duties ?? []).map(workMins));

  const count = (duties ?? []).length;
  const off = 7 - new Set((duties ?? []).map((d) => d.work_date)).size;
  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={{ paddingBottom: 32 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <DarkTop focused={focused}>
        <DarkTitle title={t.myDuties} sub={rangeText(week, addDays(week, 6))} right={<View style={{ flexDirection: 'row', gap: 8 }}>
          <IconButton dark icon="chevron-back" label="Week before" onPress={() => { setDay(null); setWeek(addDays(week, -7)); }} />
          <IconButton dark icon="chevron-forward" label="Next week" onPress={() => { setDay(null); setWeek(addDays(week, 7)); }} />
        </View>} />
        <View style={{ flexDirection: 'row', gap: 26, marginTop: 14 }}>
          {[[`${hours} h`, 'planned'], [String(count), count === 1 ? 'duty' : 'duties'], [String(off), off === 1 ? 'day off' : 'days off']].map(([n, l]) => (
            <View key={l} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
              <T style={{ fontFamily: fontHead, fontSize: 24, color: colors.highlight }}>{n}</T><T style={{ color: colors.heroText, fontSize: 14 }}>{l}</T>
            </View>
          ))}
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 6, marginTop: 14 }}>
          {days.map((d) => {
            const mins = (duties ?? []).filter((x) => x.work_date === d).reduce((a, x) => a + workMins(x), 0);
            const on = d === day;
            return (
              <Pressable key={d} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${WEEKDAY_SHORT[isoWeekday(d) - 1]} ${Number(d.slice(8))}, ${mins ? `${Math.round(mins / 60)} hours` : t.off}`}
                onPress={() => setDay(on ? null : d)} style={{ flex: 1, alignItems: 'center', borderRadius: 16, paddingVertical: 8, backgroundColor: on ? onDark.line : 'transparent' }}>
                <View style={{ height: 54, width: '100%', justifyContent: 'flex-end', paddingHorizontal: 5 }}>
                  <View style={{ height: mins ? Math.max(8, (mins / most) * 54) : 3, borderRadius: mins ? 7 : 2, backgroundColor: !mins ? onDark.line : d < today ? onDark.teal : colors.highlight }} />
                </View>
                <T style={{ fontSize: 12.5, color: d === today ? '#FFFFFF' : colors.heroText, marginTop: 7, fontFamily: d === today ? fontSemi : undefined }}>{d === today ? t.today : WEEKDAY_SHORT[isoWeekday(d) - 1]!}</T>
                <T style={{ fontFamily: fontHead, fontSize: 16, color: '#FFFFFF' }}>{String(Number(d.slice(8)))}</T>
              </Pressable>
            );
          })}
        </View>
      </DarkTop>
      <View style={{ padding: 20, paddingTop: 16 }}>
      {unconfirmed > 0 && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.highlight, borderRadius: 22, padding: 14, paddingLeft: 18, marginBottom: 14 }}>
          <T style={{ fontFamily: fontSemi, flex: 1, color: colors.main }}>{t.toConfirm(unconfirmed)}</T>
          <SmallButton label={unconfirmed > 1 ? t.confirmAll : t.confirm} busy={confirming} onPress={async () => { setConfirming(true); await confirmMyDuties(supabase()).catch((e) => setError(e.message)); await load(); setConfirming(false); }} />
        </View>
      )}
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
          {new Date(d.ends_at).getTime() > Date.now() ? <Ionicons accessibilityLabel={d.status === 'sent' ? t.notConfirmed : t.confirmed} name={d.status === 'sent' ? 'ellipse-outline' : 'checkmark-circle'} size={24} color={d.status === 'sent' ? '#B7C4BF' : colors.main} /> : null}
        </Pressable>
      ))}
      {shown.length === 0 && <T style={{ color: colors.textSecondary, marginTop: 12 }}>{day ? t.off : t.noDuty}</T>}
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
        <View style={{ flex: 1 }}><SmallButton icon="add-circle-outline" label={t.extraShifts} onPress={() => router.push('/extra-shifts')} /></View>
        <View style={{ flex: 1 }}><SmallButton kind="quiet" icon="swap-horizontal" label={t.swapDuty} onPress={() => router.push('/swap')} /></View>
      </View>
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 14, marginBottom: 10, minHeight: 48 },
  date: { width: 54, height: 58, borderRadius: 16, backgroundColor: colors.quiet, alignItems: 'center', justifyContent: 'center' },
});
