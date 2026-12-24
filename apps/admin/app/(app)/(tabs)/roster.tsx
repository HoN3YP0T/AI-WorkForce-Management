import { attendanceDay, listHotels, listSupervisorHotels, openPosts, type AttendanceRow, type Hotel, type OpenPost } from '@workforce/api';
import { Loading, Message, T, fontHead, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, addDays, dubaiTime, dubaiToday, isoWeekday, minutesText } from '@workforce/validation';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

/** Roster for one hotel and one day: empty posts to fill, then who is on and whether they have clocked in. */
export default function Roster() {
  const { profile } = useAuth();
  const plans = profile?.role === 'owner' || profile?.role === 'operations';
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [hotelId, setHotelId] = useState<string | null>(null);
  const [date, setDate] = useState(dubaiToday());
  const [open, setOpen] = useState<OpenPost[] | null>(null);
  const [rows, setRows] = useState<AttendanceRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    (async () => {
      const db = supabase();
      let h = await listHotels(db, { activeOnly: true });
      if (profile?.role === 'supervisor') {
        const mine = new Set((await listSupervisorHotels(db)).filter((x) => x.profile_id === profile.id).map((x) => x.hotel_id));
        h = h.filter((x) => mine.has(x.id));
      }
      setHotels(h);
      setHotelId((c) => c ?? h[0]?.id ?? null);
    })().catch((e) => setError(e.message));
  }, [profile]);

  const load = useCallback(async () => {
    if (!hotelId) return;
    const db = supabase();
    try {
      const [o, r] = await Promise.all([openPosts(db, date, date, hotelId), attendanceDay(db, hotelId, date)]);
      setOpen(o.filter((x) => x.missing > 0));
      setRows(r);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [hotelId, date]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (!open && !error && hotels.length === 0) return <Loading />;
  const now = Date.now();

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={s.page}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <T style={s.h1}>Roster</T>
      {plans && (
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
          <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/staff-hotel', params: hotelId ? { hotel: hotelId } : {} })}
            style={[s.quick, { backgroundColor: colors.main }]}>
            <T style={{ color: colors.highlight, fontWeight: '700' }}>⚡ Staff a hotel</T>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => router.push('/copy-week')} style={[s.quick, { backgroundColor: colors.card }]}>
            <T style={{ fontWeight: '700' }}>Copy last week</T>
          </Pressable>
        </View>
      )}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 12 }}>
        {hotels.map((h) => (
          <Pressable key={h.id} accessibilityRole="button" accessibilityState={{ selected: h.id === hotelId }} onPress={() => setHotelId(h.id)}
            style={[s.chip, h.id === hotelId && { backgroundColor: colors.main }]}>
            <T style={{ fontWeight: '600', color: h.id === hotelId ? '#fff' : colors.text }}>{h.short_name}</T>
          </Pressable>
        ))}
      </ScrollView>
      <View style={s.dayRow}>
        <Pressable accessibilityRole="button" accessibilityLabel="Day before" onPress={() => setDate(addDays(date, -1))} style={s.arrow}><T style={{ fontSize: 24 }}>‹</T></Pressable>
        <T style={{ fontSize: 19, fontWeight: '600' }}>{`${date === dubaiToday() ? 'Today, ' : ''}${WEEKDAY_SHORT[isoWeekday(date) - 1]} ${Number(date.slice(8))}`}</T>
        <Pressable accessibilityRole="button" accessibilityLabel="Next day" onPress={() => setDate(addDays(date, 1))} style={s.arrow}><T style={{ fontSize: 24 }}>›</T></Pressable>
      </View>
      <Message error={error} />
      {open?.map((o) => (
        <Pressable key={o.post_id} disabled={!plans} accessibilityRole="button"
          onPress={() => router.push({ pathname: '/fill', params: { post: o.post_id, date } })} style={[s.card, { backgroundColor: colors.warningSoft }]}>
          <View style={{ flex: 1 }}>
            <T style={{ color: colors.warning, fontWeight: '700', fontSize: 17 }}>{`⚠ ${o.missing} empty`}</T>
            <T style={{ fontSize: 18, fontWeight: '600' }}>{`${dubaiTime(o.starts_at)} – ${dubaiTime(o.ends_at)}`}</T>
            <T style={{ color: colors.textSecondary }}>{o.department}</T>
          </View>
          {plans && <T style={{ fontWeight: '700', color: colors.warning, fontSize: 18 }}>Fill ›</T>}
        </Pressable>
      ))}
      {rows.map((r) => {
        const started = new Date(r.starts_at).getTime() < now;
        const status = r.clock_in_at
          ? `${r.state === 'late' ? `Late ${minutesText(r.late_minutes ?? 0)}` : 'In'} ${dubaiTime(r.clock_in_at)}${r.clock_out_at ? `, out ${dubaiTime(r.clock_out_at)}` : ''}`
          : started ? (new Date(r.ends_at).getTime() < now ? 'Absent' : 'Not arrived') : 'Starts later';
        const warn = !r.clock_in_at && started;
        return (
          <Pressable key={r.duty_id} disabled={!plans} accessibilityRole="button" accessibilityHint="Change, give to someone else or cancel"
            onPress={() => router.push({ pathname: '/duty-edit', params: { id: r.duty_id } })} style={s.card}>
            <View style={{ flex: 1 }}>
              <T style={{ fontSize: 18, fontWeight: '600' }}>{r.full_name}</T>
              <T style={{ color: colors.textSecondary }}>{`${r.job_role}, ${dubaiTime(r.starts_at)} – ${dubaiTime(r.ends_at)}`}</T>
            </View>
            <T style={{ fontWeight: '600', color: warn ? colors.warning : colors.text, maxWidth: 130, textAlign: 'right' }}>{(warn ? '⚠ ' : '') + status}</T>
            {plans && <T style={{ color: colors.textSecondary, fontSize: 20 }}>›</T>}
          </Pressable>
        );
      })}
      {rows.length === 0 && open?.length === 0 && <T style={{ color: colors.textSecondary }}>No duties sent for this day.</T>}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  page: { padding: 20, paddingTop: 48, paddingBottom: 32, backgroundColor: colors.background, flexGrow: 1 },
  h1: { fontFamily: fontHead, fontSize: 34 },
  chip: { minHeight: 48, paddingHorizontal: 16, borderRadius: 16, backgroundColor: colors.card, justifyContent: 'center', marginRight: 8 },
  dayRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  quick: { flex: 1, minHeight: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  arrow: { width: 48, height: 48, borderRadius: 16, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.card, borderRadius: 22, padding: 18, marginBottom: 10, minHeight: 48 },
});
