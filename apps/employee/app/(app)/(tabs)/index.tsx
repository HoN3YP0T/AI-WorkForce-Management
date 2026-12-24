import { listNotifications, markDutySeen, myDaysWorked, myDuties, myDutyChanges, myPay, owedSummary, type MyDuty } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Avatar, Button, Card, FadeIn, ListCard, ListRow, Loading, MapArt, Message, Pill, RoundButton, SectionLabel, SlideButton, T, loadWithRetry, fontHead, fontSemi, supabase, useAuth, usePagePadding } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, addDays, dubaiDate, dubaiTime, dubaiToday, formatAed, formatDate, isoWeekday, longDay } from '@workforce/validation';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { dropPunch, usePunchQueue } from '../../../lib/punches';
import { askToTurnOnLocation, useTracking } from '../../../lib/tracking';

const t = strings('en');

type Latest = { key: string; summary: string; created_at: string; go: () => void };
type Data = {
  duties: MyDuty[];
  latest: Latest[];
  days: { worked: number; planned: number };
  unread: number;
  owed: number;
  pay: { net_fils: number; due_on: string } | null;
};

function dayWord(date: string, today: string) {
  if (date === today) return 'today';
  if (date === addDays(today, 1)) return 'tomorrow';
  return `${WEEKDAY_SHORT[isoWeekday(date) - 1]} ${Number(date.slice(8))}`;
}

function ago(at: string, today: string) {
  const d = dubaiDate(at);
  if (d === today) return t.today;
  return WEEKDAY_SHORT[isoWeekday(d) - 1]!;
}

export default function Home() {
  const pad = usePagePadding();
  const { profile } = useAuth();
  const { queue, sync } = usePunchQueue();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const today = dubaiToday();

  const load = useCallback(async () => {
    if (!profile?.employee_id) return;
    const db = supabase();
    try {
      const employeeId = profile.employee_id;
      const [duties, changes, days, notes, owe, pay] = await loadWithRetry(() => Promise.all([
        myDuties(db, addDays(today, -1), addDays(today, 14)),
        myDutyChanges(db, 3),
        myDaysWorked(db, employeeId, today.slice(0, 8) + '01', today),
        listNotifications(db, 20),
        owedSummary(db),
        myPay(db).catch(() => null),
      ]));
      // Latest: duty changes, answers to my requests, fines and office replies.
      const latest: Latest[] = [
        ...changes.map((c) => ({ key: c.duty_id + c.created_at, summary: c.summary, created_at: c.created_at, go: () => router.push(`/duty/${c.duty_id}`) })),
        ...notes.filter((n) => ['request_decided', 'fine', 'message', 'message_group', 'payslip'].includes(n.kind)).map((n) => ({
          key: n.id, summary: n.kind === 'message' || n.kind === 'message_group' ? `${n.title}: ${n.body}` : n.body, created_at: n.created_at,
          go: () => (n.kind === 'message_group' ? router.push('/notifications')
            : n.kind === 'message' ? router.push({ pathname: '/chat', params: { kind: n.title.includes('owner') ? 'private_owner' : 'office' } })
            : n.kind === 'payslip' ? router.push('/payslips')
            : n.kind === 'fine' ? router.push('/owe') : router.push('/leave')),
        })),
      ].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 4);
      setData({
        duties, latest, days, unread: notes.filter((n) => !n.read_at).length, owed: owe.owed_fils,
        pay: pay && pay.inputs.has_terms !== false ? { net_fils: pay.result.net_fils, due_on: pay.due_on } : null,
      });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [profile?.employee_id, today]);

  // Load on first show as well as on focus: the first screen after opening the app (or after unlock) can miss its
  // focus event while the screens slide in, which left Today loading until you switched tabs and back.
  const lastLoad = useRef(0);
  const loadOnce = useCallback(() => {
    if (!profile?.employee_id || Date.now() - lastLoad.current < 2000) return;
    lastLoad.current = Date.now();
    load();
  }, [load, profile?.employee_id]);
  useEffect(() => { loadOnce(); }, [loadOnce]);
  useFocusEffect(loadOnce);

  const now = Date.now();
  const queuedIn = new Set(queue.filter((q) => q.kind === 'clock_in').map((q) => q.dutyId));
  const queuedOut = new Set(queue.filter((q) => q.kind === 'clock_out').map((q) => q.dutyId));
  const isIn = (d: MyDuty) => !!d.clock_in_at || queuedIn.has(d.id);
  const isOut = (d: MyDuty) => !!d.clock_out_at || queuedOut.has(d.id);
  const duties = data?.duties ?? [];
  // A duty you are clocked in on comes first; otherwise the next one that has not ended.
  const current = duties.find((d) => isIn(d) && !isOut(d) && new Date(d.ends_at).getTime() + 6 * 3600_000 > now);
  // Location during the shift: kept running while clocked in (unknown while the duties could not load).
  const track = useTracking(data ? (current ? { dutyId: current.id, endsAt: current.ends_at, hotelName: current.hotel_name } : null) : undefined);

  if (!data && !error) return <Loading />;
  const next = current ?? duties.find((d) => !isIn(d) && new Date(d.ends_at).getTime() > now);
  const opensAt = next ? new Date(next.starts_at).getTime() - 60 * 60_000 : 0;
  const canClockIn = next && !current && now >= opensAt;
  const unsent = queue.filter((q) => !q.error);
  const refused = queue.filter((q) => q.error);

  const startMs = next ? new Date(next.starts_at).getTime() : 0;
  const endMs = next ? new Date(next.ends_at).getTime() : 0;
  const minsToStart = Math.round((startMs - now) / 60_000);
  const inText = minsToStart >= 60 ? `${Math.floor(minsToStart / 60)} h ${minsToStart % 60} min` : `${Math.max(0, minsToStart)} min`;
  const clockedAt = current ? dubaiTime(current.clock_in_at ?? queue.find((q) => q.dutyId === current.id)?.deviceTime ?? current.starts_at) : '';
  const progress = current ? Math.min(1, Math.max(0.02, (now - startMs) / Math.max(1, endMs - startMs))) : 0.02;
  const name = profile?.full_name ?? '';
  const facts = next ? [
    next.pickup_time ? { icon: 'bus-outline' as const, text: `${t.pickup} ${next.pickup_time}` } : null,
    next.uniform_note ? { icon: 'shirt-outline' as const, text: next.uniform_note } : null,
    next.supervisor_name ? { icon: 'person-outline' as const, text: next.supervisor_name } : null,
  ].filter((x): x is { icon: 'bus-outline' | 'shirt-outline' | 'person-outline'; text: string } => !!x) : [];
  const stops = next ? [
    ...(next.pickup_time ? [{ time: next.pickup_time, label: t.pickup }] : []),
    { time: dubaiTime(next.starts_at), label: t.start },
    { time: dubaiTime(next.ends_at), label: t.finish },
  ] : [];
  const trackLine = current && track?.on && track.dutyId === current.id
    ? (!track.allowed ? t.locationNotAllowed : !track.gps ? t.locationOff : !track.running ? t.trackingStopped : t.trackingOn) : null;

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={{ paddingBottom: 28 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await sync().catch(() => {}); await load(); setRefreshing(false); }} />}>
      <View>
        <MapArt height={300 + pad.paddingTop * 0.4} />
        <View style={[s.top, { position: 'absolute', left: 16, right: 16, top: pad.paddingTop - 14 }]}>
          <Pressable accessibilityRole="button" onPress={() => router.push('/me')} style={[s.glass, s.hiPill]}>
            <Avatar name={name || '?'} size={40} />
            <View>
              <T style={{ fontFamily: fontSemi, fontSize: 15 }}>{t.hi(name.split(' ')[0] ?? '')}</T>
              <T style={{ color: colors.textSecondary, fontSize: 12 }}>{longDay(today)}</T>
            </View>
          </Pressable>
          <RoundButton glass label={t.notifications} dot={!!data?.unread} onPress={() => router.push('/notifications')} />
        </View>
        {next ? (
          <View style={[s.glass, s.chip]}>
            <View style={[s.dot, { backgroundColor: trackLine && trackLine !== t.trackingOn ? colors.warning : colors.main }]} />
            <T style={{ fontFamily: fontSemi, fontSize: 13 }}>{trackLine ?? next.hotel_name}</T>
          </View>
        ) : null}
      </View>

      <FadeIn style={s.sheet}>
        <View style={s.grab} />
        {unsent.length > 0 && (
          <View style={[s.note, { backgroundColor: colors.quiet }]}>
            <T style={{ fontFamily: fontSemi }}>{t.waitingToSend(unsent.length)}</T>
            <Button label={t.tryAgain} kind="plain" onPress={async () => { await sync(); await load(); }} />
          </View>
        )}
        {refused.map((q) => (
          <View key={q.clientRef} style={[s.note, { backgroundColor: colors.warningSoft }]}>
            <T style={{ fontFamily: fontSemi, color: colors.warning }}>{`${q.kind === 'clock_in' ? t.clockIn : t.clockOut}, ${q.hotelName}: ${t.notSent}`}</T>
            <T style={{ marginTop: 4 }}>{q.error}</T>
            <T style={{ marginTop: 4 }}>{t.askSupervisor}</T>
            <Button label={t.remove} kind="plain" onPress={() => dropPunch(q.clientRef)} />
          </View>
        ))}
        <Message error={error} />

        {next ? (
          <>
            <View style={s.between}>
              <T style={s.label}>{current || next.work_date === today ? t.todaysShift : `${t.nextDuty} · ${dayWord(next.work_date, today)}`}</T>
              {current ? <Pill tone="green" text={t.onShiftSince(clockedAt)} />
                : minsToStart > 0 && next.work_date === today ? <Pill tone="lime" text={t.startsIn(inText)} /> : null}
            </View>
            <T style={s.bigTime}>{`${dubaiTime(next.starts_at)} – ${dubaiTime(next.ends_at)}`}</T>
            <T style={{ fontFamily: fontSemi, fontSize: 17, marginTop: 6 }}>{next.hotel_name}</T>
            <T style={{ color: colors.textSecondary, fontSize: 15, marginTop: 2 }}>{[next.department, next.area_note?.toLowerCase()].filter(Boolean).join(', ')}</T>
            {next.status === 'sent' && next.change_summary ? (
              <View style={{ marginTop: 10 }}><Pill tone="warn" icon="alert-circle" text={`${t.changed}: ${next.change_summary}`} /></View>
            ) : null}

            <View style={{ marginTop: 18 }}>
              <View style={s.track}><View style={[s.trackFill, { width: `${Math.round(progress * 100)}%` }]} /></View>
              <View style={[s.between, { marginTop: 10 }]}>
                {stops.map((x, i) => (
                  <View key={x.label} style={{ alignItems: i === 0 ? 'flex-start' : i === stops.length - 1 ? 'flex-end' : 'center' }}>
                    <T style={{ fontFamily: fontSemi, fontSize: 13 }}>{x.time}</T>
                    <T style={{ color: colors.textSecondary, fontSize: 12 }}>{x.label}</T>
                  </View>
                ))}
              </View>
            </View>

            {facts.length > 0 && (
              <View style={s.facts}>
                {facts.map((f, i) => (
                  <View key={f.icon} style={[s.fact, i > 0 ? { borderLeftWidth: 1, borderLeftColor: colors.line } : null]}>
                    <Ionicons name={f.icon} size={16} color={colors.main} />
                    <T style={{ fontFamily: fontSemi, fontSize: 12, flexShrink: 1 }}>{f.text}</T>
                  </View>
                ))}
              </View>
            )}

            {next.status === 'sent' && (
              <Button label={t.seenThis} kind="quiet" onPress={async () => { await markDutySeen(supabase(), next.id).catch((e) => setError(e.message)); load(); }} />
            )}
            {current && track?.on && track.dutyId === current.id && (!track.allowed || !track.gps || !track.net || track.waiting > 0) ? (
              <View style={[s.note, { backgroundColor: colors.quiet, marginTop: 14, marginBottom: 0 }]}>
                {!track.allowed ? <Button label={t.openSettings} kind="plain" onPress={() => Linking.openSettings()} />
                  : !track.gps ? <Button label={t.turnOnLocation} kind="plain" onPress={() => askToTurnOnLocation()} /> : null}
                {!track.net && <T style={{ fontSize: 15 }}>{t.internetOff}</T>}
                {track.net && track.waiting > 0 && <T style={{ fontSize: 15 }}>{t.trackingWaiting(track.waiting)}</T>}
              </View>
            ) : null}

            {current ? (
              <SlideButton reverse label={t.slideToClockOut} onDone={() => router.push({ pathname: '/clock', params: { duty: current.id, kind: 'clock_out' } })} />
            ) : canClockIn ? (
              <SlideButton label={t.slideToClockIn} onDone={() => router.push({ pathname: '/clock', params: { duty: next.id, kind: 'clock_in' } })} />
            ) : (
              <View style={[s.note, { backgroundColor: colors.quiet, marginTop: 16, marginBottom: 0, flexDirection: 'row', alignItems: 'center', gap: 10 }]}>
                <Ionicons name="time-outline" size={20} color={colors.main} />
                <T style={{ flex: 1, fontSize: 15 }}>{t.clockFrom(`${dayWord(dubaiDate(new Date(opensAt)), today)} ${dubaiTime(new Date(opensAt))}`)}</T>
              </View>
            )}
            {!current && (
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 10 }}>
                <Ionicons name="shield-checkmark-outline" size={14} color={colors.textSecondary} />
                <T style={{ color: colors.textSecondary, fontSize: 12 }}>{t.checksNote}</T>
              </View>
            )}
          </>
        ) : (
          <View style={{ alignItems: 'center', paddingVertical: 24, gap: 10 }}>
            <View style={s.bigIcon}><Ionicons name="sunny-outline" size={28} color={colors.main} /></View>
            <T style={{ textAlign: 'center', color: colors.textSecondary }}>{t.noDuty}</T>
          </View>
        )}
      </FadeIn>

      <View style={{ paddingHorizontal: 20 }}>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          {data?.pay && (
            <Pressable accessibilityRole="button" onPress={() => router.push('/pay')} style={[s.tile, { flex: 1.3 }]}>
              <T style={s.tileLabel}>{t.nextPayBy(formatDate(data.pay.due_on).replace(/ \d{4}$/, ''))}</T>
              <T style={s.tileBig}>{`AED ${formatAed(data.pay.net_fils)}`}</T>
            </Pressable>
          )}
          <View style={[s.tile, { flex: 1 }]}>
            <T style={s.tileLabel}>{t.daysWorked}</T>
            <T style={s.tileBig}>{`${data?.days.worked ?? 0}/${data?.days.planned ?? 0}`}</T>
          </View>
        </View>
        {(data?.owed ?? 0) > 0 && (
          <ListCard style={{ marginTop: 12, marginBottom: 0 }}>
            <ListRow first icon="card-outline" label={t.youOwe} value={`AED ${formatAed(Math.max(0, data?.owed ?? 0))}`} tone="warn" onPress={() => router.push('/owe')} />
          </ListCard>
        )}

        <SectionLabel style={{ marginTop: 20 }}>{t.latest}</SectionLabel>
        {data && data.latest.length > 0 ? (
          <ListCard>
            {data.latest.map((c, i) => (
              <ListRow key={c.key} first={i === 0} icon="notifications-outline" label={c.summary} value={ago(c.created_at, today)} onPress={c.go} />
            ))}
          </ListCard>
        ) : (
          <T style={{ color: colors.textSecondary }}>{t.noNews}</T>
        )}
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  glass: { backgroundColor: 'rgba(255,255,255,0.92)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.95)', elevation: 6,
    shadowColor: colors.main, shadowOpacity: 0.12, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } },
  hiPill: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 52, borderRadius: 26, paddingLeft: 6, paddingRight: 16 },
  chip: { position: 'absolute', left: 16, bottom: 46, flexDirection: 'row', alignItems: 'center', gap: 8, height: 34, borderRadius: 17, paddingHorizontal: 12, maxWidth: 320 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  sheet: { backgroundColor: colors.card, marginTop: -32, borderRadius: 32, padding: 20, paddingTop: 10, marginBottom: 18,
    elevation: 10, shadowColor: colors.main, shadowOpacity: 0.12, shadowRadius: 24, shadowOffset: { width: 0, height: -8 } },
  grab: { width: 44, height: 5, borderRadius: 3, backgroundColor: '#D5DEDA', alignSelf: 'center', marginBottom: 14 },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  label: { fontSize: 12, fontWeight: '700', letterSpacing: 0.8, textTransform: 'uppercase', color: colors.textSecondary },
  bigTime: { fontFamily: fontHead, fontSize: 38, color: colors.text, marginTop: 10, letterSpacing: -1 },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.quiet, overflow: 'hidden' },
  trackFill: { height: 6, borderRadius: 3, backgroundColor: colors.main },
  facts: { flexDirection: 'row', borderWidth: 1, borderColor: colors.line, borderRadius: 18, paddingVertical: 12, marginTop: 16 },
  fact: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 6 },
  note: { borderRadius: 18, padding: 14, marginBottom: 12 },
  bigIcon: { width: 60, height: 60, borderRadius: 20, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' },
  tile: { backgroundColor: colors.card, borderRadius: 24, borderWidth: 1, borderColor: colors.line, padding: 16 },
  tileLabel: { color: colors.textSecondary, fontSize: 13 },
  tileBig: { fontFamily: fontHead, fontSize: 22, marginTop: 6, color: colors.text },
});
