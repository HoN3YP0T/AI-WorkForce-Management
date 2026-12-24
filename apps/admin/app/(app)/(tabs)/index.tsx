import { countsLine, listExpiring, listNotifications, notArrived, officeThreads, openPosts, requestsCount, todayByHotel, trackDay, type ExpiryRow, type HotelToday, type NotArrived, type OpenPost, type RequestCounts, type TrackDayRow } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Loading, Message, Pill, RoundButton, SectionLabel, T, fontHead, fontSemi, loadWithRetry, supabase, useAuth, usePagePadding, type IconName } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, dubaiTime, dubaiToday, formatDate, isoWeekday } from '@workforce/validation';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

const t = strings('en');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

type Data = { hotels: HotelToday[]; late: NotArrived[]; empty: OpenPost[]; docs: ExpiryRow[] | null; unread: number; requests: RequestCounts | null; messages: number; shifts: TrackDayRow[] | null };

function Line({ n, warn, title, sub, onPress, icon, first }: { n: number; warn?: boolean; title: string; sub: string; onPress: () => void; icon: IconName; first?: boolean }) {
  const hot = warn && n > 0;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={[s.line, first ? { borderTopWidth: 0 } : null]}>
      <View style={[s.lineIcon, { backgroundColor: hot ? colors.warningSoft : colors.tint }]}>
        <Ionicons name={icon} size={19} color={hot ? colors.warning : colors.main} />
      </View>
      <View style={{ flex: 1 }}>
        <T style={{ fontFamily: fontSemi, fontSize: 15 }}>{title}</T>
        <T style={{ color: colors.textSecondary, fontSize: 13, marginTop: 2 }}>{sub}</T>
      </View>
      <T style={[s.lineN, hot ? { color: colors.warning } : {}]}>{String(n)}</T>
      <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
    </Pressable>
  );
}

/** Today (design: admin-1-today). */
export default function Today() {
  const { profile } = useAuth();
  const pad = usePagePadding();
  const seesDocs = !!profile && ['owner', 'hr', 'operations'].includes(profile.role);
  const office = !!profile && profile.role !== 'supervisor';
  const plans = !!profile && ['owner', 'operations'].includes(profile.role);
  // Location during shifts: owner, HR, operations and supervisors (not the accountant).
  const seesShifts = !!profile && ['owner', 'hr', 'operations', 'supervisor'].includes(profile.role);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [now, setNow] = useState(new Date());

  const load = useCallback(async () => {
    const db = supabase();
    const today = dubaiToday();
    try {
      const [hotels, late, empty, docs, notes, requests, threads, shifts] = await loadWithRetry(() => Promise.all([
        todayByHotel(db), notArrived(db), openPosts(db, today, today),
        seesDocs ? listExpiring(db, 30) : Promise.resolve(null), listNotifications(db, 30),
        office ? requestsCount(db) : Promise.resolve(null), office ? officeThreads(db, 80) : Promise.resolve([]),
        seesShifts ? trackDay(db).catch(() => null) : Promise.resolve(null),
      ]));
      setData({
        hotels, late, empty: empty.filter((x) => x.missing > 0), docs, unread: notes.filter((n) => !n.read_at).length,
        requests, messages: threads.reduce((a, x) => a + x.unread, 0), shifts,
      });
      setNow(new Date());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [seesDocs, office, seesShifts]);

  // Load on first show as well as on focus: the first screen after opening the app (or after unlock) can miss its
  // focus event while the screens slide in, which left Today loading until you switched tabs and back.
  const lastLoad = useRef(0);
  const loadOnce = useCallback(() => {
    if (Date.now() - lastLoad.current < 2000) return;
    lastLoad.current = Date.now();
    load();
  }, [load]);
  useEffect(() => { loadOnce(); }, [loadOnce]);
  useFocusEffect(loadOnce);
  useEffect(() => { const h = setInterval(load, 60_000); return () => clearInterval(h); }, [load]);

  if (!data && !error) return <Loading />;
  const hotels = data?.hotels ?? [];
  const sum = (k: keyof HotelToday) => hotels.reduce((a, h) => a + (h[k] as number), 0);
  const today = dubaiToday();
  const emptyCount = (data?.empty ?? []).reduce((a, x) => a + x.missing, 0);
  const emptyHotels = [...new Set((data?.empty ?? []).map((x) => x.hotel_short))].join(', ');
  const firstDoc = data?.docs?.[0];

  return (
    <ScrollView style={{ backgroundColor: colors.background }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <View style={[s.top, { paddingTop: pad.paddingTop }]}>
        <View style={{ flex: 1 }}>
          <T style={s.label}>{`${WEEKDAY_SHORT[isoWeekday(today) - 1]} ${Number(today.slice(8))} ${MONTHS[Number(today.slice(5, 7)) - 1]} · ${dubaiTime(now)}`}</T>
          <T style={s.h1}>{t.today}</T>
        </View>
        <RoundButton label={t.notifications} dot={!!data?.unread} onPress={() => router.push('/notifications')} />
      </View>
      <View style={s.head}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <T style={{ color: colors.heroText, fontSize: 14 }}>Staff right now</T>
          <Pill tone="lime" icon="radio-button-on" text="Live" />
        </View>
        <View style={{ flexDirection: 'row', marginTop: 12 }}>
          {[[sum('clocked_in'), 'clocked in', colors.highlight], [sum('start_later'), 'start later', '#FFFFFF'], [sum('not_arrived'), 'not arrived', '#FFB49C']].map(([n, l, c], i) => (
            <View key={String(l)} style={[{ flex: 1, paddingLeft: i ? 14 : 0 }, i ? { borderLeftWidth: 1, borderLeftColor: 'rgba(255,255,255,0.16)' } : null]}>
              <T style={{ fontFamily: fontHead, fontSize: 38, color: String(c), letterSpacing: -1 }}>{String(n)}</T>
              <T style={{ color: colors.heroText, fontSize: 13 }}>{String(l)}</T>
            </View>
          ))}
        </View>
      </View>
      <View style={{ paddingHorizontal: 20, paddingBottom: 24 }}>
        <Message error={error} />
        {plans && (
          <Pressable accessibilityRole="button" onPress={() => router.push('/give-duty')} style={s.give}>
            <Ionicons name="add-circle" size={24} color={colors.main} />
            <T style={{ fontFamily: fontSemi, fontSize: 17, color: colors.main, flex: 1 }}>Give a duty</T>
            <Ionicons name="chevron-forward" size={18} color={colors.main} />
          </Pressable>
        )}
        <SectionLabel>Needs you</SectionLabel>
        <View style={s.card}>
          <Line first icon="grid-outline" n={emptyCount} warn title="Empty posts today" sub={emptyHotels || 'Every post is filled'} onPress={() => router.push('/roster')} />
          <Line icon="people-circle-outline" n={data?.late.length ?? 0} warn title="Shift check"
            sub={(data?.late.length ?? 0) > 0 ? `${data?.late.length} not in yet. Call, clock in or replace` : 'Everyone on shift is in'} onPress={() => router.push('/shift-check')} />
          {data?.shifts && (() => {
            const live = data.shifts.filter((x) => x.live);
            const off = live.filter((x) => x.off_now).length;
            const away = live.filter((x) => !x.off_now && x.last_distance_m != null && x.last_distance_m > x.clock_radius_m).length;
            const sub = off || away ? [off ? `${off} with location off now` : '', away ? `${away} away from the hotel` : ''].filter(Boolean).join(', ') : 'Location on for everyone';
            return <Line icon="navigate-outline" n={live.length} warn={off + away > 0} title="On shift now" sub={sub} onPress={() => router.push('/shifts')} />;
          })()}
          {data?.requests && (
            <Line icon="checkmark-done-outline" n={data.requests.total} title="Requests waiting" sub={countsLine(data.requests)} onPress={() => router.push('/requests')} />
          )}
          {office && data && data.messages > 0 && (
            <Line icon="chatbubbles-outline" n={data.messages} title="New messages" sub="From staff" onPress={() => router.push('/messages')} />
          )}
          {data?.docs && (
            <Line icon="document-text-outline" n={data.docs.length} title="Documents expire soon" sub={firstDoc ? `First one on ${formatDate(firstDoc.expires_on).replace(/ \d{4}$/, '')}` : 'None in the next 30 days'} onPress={() => router.push('/expiring')} />
          )}
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <SectionLabel>Hotels now</SectionLabel>
          <T style={{ fontFamily: fontSemi, fontSize: 13, marginBottom: 8 }}>{`${sum('posts_filled')} of ${sum('posts_needed')} posts filled`}</T>
        </View>
        <View style={[s.card, { paddingVertical: 16 }]}>
          {hotels.map((h) => {
            const short = h.posts_needed - h.posts_filled;
            const pct = h.posts_needed ? h.posts_filled / h.posts_needed : 1;
            return (
              <View key={h.hotel_id} style={{ marginTop: 12 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <T style={{ fontFamily: fontSemi, fontSize: 15 }}>{h.hotel_name}</T>
                  <T style={{ fontSize: 14, color: short > 0 ? colors.warning : colors.textSecondary, fontFamily: short > 0 ? fontSemi : undefined }}>
                    {`${short > 0 ? `${short} short` : 'Full'}, ${h.posts_filled}/${h.posts_needed}`}
                  </T>
                </View>
                <View style={s.bar}><View style={[s.fill, { width: `${Math.round(pct * 100)}%`, backgroundColor: short > 0 ? colors.warning : colors.main }]} /></View>
              </View>
            );
          })}
          {hotels.length === 0 && <T style={{ color: colors.textSecondary }}>No hotels yet.</T>}
        </View>
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 20, marginBottom: 16, gap: 12 },
  label: { fontSize: 12, fontWeight: '700', letterSpacing: 0.8, textTransform: 'uppercase', color: colors.textSecondary },
  h1: { fontFamily: fontHead, fontSize: 30, color: colors.text, letterSpacing: -0.6, marginTop: 4 },
  head: { backgroundColor: colors.main, borderRadius: 28, marginHorizontal: 20, padding: 20, marginBottom: 6 },
  card: { backgroundColor: colors.card, borderRadius: 24, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 16, marginBottom: 12, overflow: 'hidden' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, minHeight: 64, borderTopWidth: 1, borderTopColor: colors.quiet },
  lineIcon: { width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  lineN: { fontFamily: fontHead, fontSize: 22, minWidth: 28, textAlign: 'right' },
  bar: { height: 8, borderRadius: 4, backgroundColor: colors.quiet, marginTop: 8, overflow: 'hidden' },
  give: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.highlight, borderRadius: 20, paddingHorizontal: 18, paddingVertical: 16, marginTop: 10 },
  fill: { height: 8, borderRadius: 4, backgroundColor: colors.main },
});
