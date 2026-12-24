import { confirmMyDuties, listDocuments, listNotifications, myAsks, myCoverOffers, myDaysWorked, myDuties, myDutyChanges, myPapersSent, myPay, myReports, owedSummary, type CoverOffer, type DutyReport, type MyDuty, type ReportKind } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Avatar, Button, FadeIn, IconButton, ListCard, ListRow, Loading, Message, Pill, SectionLabel, ShiftSky, Shortcuts, SlideButton, SmallButton, T, fontBig, fontHead, fontSemi, loadWithRetry, supabase, useAuth } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { DOC_LABELS, WEEKDAY_SHORT, addDays, daysBetween, dubaiDate, dubaiTime, dubaiToday, formatAed, formatDate, isoWeekday, longDay } from '@workforce/validation';
import { router, useFocusEffect, useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { AreYouComing, OfferedShift } from '../../../components/offers';
import { TellOffice, ToldOffice, canSayCannotCome, canSayLate } from '../../../components/tell-office';
import { dropPunch, usePunchQueue } from '../../../lib/punches';
import { askToTurnOnLocation, useTracking } from '../../../lib/tracking';

const t = strings('en');

type Latest = { key: string; summary: string; created_at: string; go: () => void };
type Data = {
  duties: MyDuty[];
  reports: DutyReport[];
  latest: Latest[];
  days: { worked: number; planned: number };
  unread: number;
  owed: number;
  pay: { net_fils: number; due_on: string } | null;
  offers: CoverOffer[];
  asks: Record<string, string>;
  /** A paper that runs out soon and has not been sent yet. */
  paper: { name: string; left: number; type: string } | null;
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
  const focused = useIsFocused();
  const { profile } = useAuth();
  const { queue, sync } = usePunchQueue();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [telling, setTelling] = useState<ReportKind | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [ok, setOk] = useState<string | null>(null);
  const today = dubaiToday();

  const load = useCallback(async () => {
    if (!profile?.employee_id) return;
    const db = supabase();
    try {
      const employeeId = profile.employee_id;
      const [duties, changes, days, notes, owe, pay, offers, docs, sentPapers] = await loadWithRetry(() => Promise.all([
        myDuties(db, addDays(today, -1), addDays(today, 14)),
        myDutyChanges(db, 3),
        myDaysWorked(db, employeeId, today.slice(0, 8) + '01', today),
        listNotifications(db, 20),
        owedSummary(db),
        myPay(db).catch(() => null),
        myCoverOffers(db).catch(() => []),
        listDocuments(db, employeeId).catch(() => []),
        myPapersSent(db).catch(() => []),
      ]));
      // Latest: duty changes, answers to my requests, fines and office replies.
      const latest: Latest[] = [
        ...changes.map((c) => ({ key: c.duty_id + c.created_at, summary: c.summary, created_at: c.created_at, go: () => router.push(`/duty/${c.duty_id}`) })),
        ...notes.filter((n) => ['request_decided', 'fine', 'message', 'message_group', 'payslip', 'extra_shifts', 'document_update'].includes(n.kind)).map((n) => ({
          key: n.id, summary: n.kind === 'document_update' ? n.title : n.kind === 'message' || n.kind === 'message_group' ? `${n.title}: ${n.body}` : n.body, created_at: n.created_at,
          go: () => (n.kind === 'message_group' ? router.push('/notifications')
            : n.kind === 'message' ? router.push({ pathname: '/chat', params: { kind: n.title.includes('owner') ? 'private_owner' : 'office' } })
            : n.kind === 'extra_shifts' ? router.push('/extra-shifts')
            : n.kind === 'document_update' ? router.push('/documents')
            : n.kind === 'payslip' ? router.push('/payslips')
            : n.kind === 'fine' ? router.push('/owe') : router.push('/leave')),
        })),
      ].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 4);
      const open = duties.filter((d) => new Date(d.ends_at).getTime() > Date.now()).map((d) => d.id);
      const [reports, asks] = await Promise.all([myReports(db, open).catch(() => []), myAsks(db, open).catch(() => ({}))]);
      const waiting = new Set(sentPapers.filter((p) => p.status === 'pending').map((p) => p.doc_type));
      const soon = docs.filter((d) => daysBetween(today, d.expires_on) <= 30 && !waiting.has(d.doc_type)).sort((a, b) => a.expires_on.localeCompare(b.expires_on))[0];
      setData({
        duties, reports, latest, days, offers, asks, paper: soon ? { name: DOC_LABELS[soon.doc_type], left: daysBetween(today, soon.expires_on), type: soon.doc_type } : null, unread: notes.filter((n) => !n.read_at).length, owed: owe.owed_fils,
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
  // An offered shift goes to the first person who says yes, so look again every minute while Home is open.
  useEffect(() => { if (!focused) return; const h = setInterval(load, 60_000); return () => clearInterval(h); }, [load, focused]);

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
  const stops = next ? [
    ...(next.pickup_time ? [{ time: next.pickup_time, label: t.pickup }] : []),
    { time: dubaiTime(next.starts_at), label: t.start },
    { time: dubaiTime(next.ends_at), label: t.finish },
  ] : [];
  const trackLine = current && track?.on && track.dutyId === current.id
    ? (!track.allowed ? t.locationNotAllowed : !track.gps ? t.locationOff : !track.running ? t.trackingStopped : t.trackingOn) : null;

  const report = next ? data?.reports.find((r) => r.duty_id === next.id) : undefined;
  const unconfirmed = duties.filter((d) => d.status === 'sent' && new Date(d.ends_at).getTime() > now);
  const facts = next ? [
    next.pickup_place ? { icon: 'bus-outline' as const, label: t.pickupAt, value: [next.pickup_time, next.pickup_place].filter(Boolean).join(', ') } : null,
    next.uniform_note ? { icon: 'shirt-outline' as const, label: t.whatToWear, value: next.uniform_note } : null,
    next.supervisor_name ? { icon: 'person-outline' as const, label: t.supervisor, value: next.supervisor_name } : null,
  ].filter((x) => x !== null) : [];
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i)).map((d) => ({ date: d, duty: duties.find((x) => x.work_date === d) }));
  const confirmAll = async () => {
    setConfirming(true);
    await confirmMyDuties(supabase()).catch((e) => setError(e.message));
    await load();
    setConfirming(false);
  };

  return (
    <>
      <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={{ paddingBottom: 28 }}
        refreshControl={<RefreshControl refreshing={refreshing} progressViewOffset={40} onRefresh={async () => { setRefreshing(true); await sync().catch(() => {}); await load(); setRefreshing(false); }} />}>
        <ShiftSky focused={focused} hour={Number((next ? dubaiTime(next.starts_at) : dubaiTime(new Date())).slice(0, 2))} lights={current ? progress : 0}>
          <View style={s.between}>
            <Pressable accessibilityRole="button" onPress={() => router.push('/me')} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 }}>
              <Avatar name={name || '?'} size={50} />
              <View>
                <T style={{ fontFamily: fontHead, fontSize: 22, color: '#FFFFFF' }}>{t.hi(name.split(' ')[0] ?? '')}</T>
                <T style={{ color: colors.heroText, fontSize: 14 }}>{longDay(today)}</T>
              </View>
            </Pressable>
            <IconButton dark icon="notifications-outline" label={t.notifications} dot={!!data?.unread} onPress={() => router.push('/notifications')} />
          </View>

          {next ? (
            <FadeIn>
              <View style={[s.between, { marginTop: 24 }]}>
                <T style={{ color: colors.heroText, fontFamily: fontSemi, fontSize: 14 }}>{current || next.work_date === today ? t.todaysShift : `${t.nextDuty}, ${dayWord(next.work_date, today)}`}</T>
                {current ? <Pill tone="light" text={t.onShiftSince(clockedAt)} /> : minsToStart > 0 && next.work_date === today ? <Pill tone="light" text={t.startsIn(inText)} /> : null}
              </View>
              <T style={{ fontFamily: fontBig, fontSize: 53, lineHeight: 60, letterSpacing: -2.2, color: '#FFFFFF', marginTop: 4 }}>{`${dubaiTime(next.starts_at)} – ${dubaiTime(next.ends_at)}`}</T>
              <T style={{ fontFamily: fontHead, fontSize: 21, color: '#FFFFFF', marginTop: 2 }}>{next.hotel_name}</T>
              <T style={{ color: '#FFFFFF', fontSize: 15.5, marginTop: 2 }}>{[next.department, next.area_note?.toLowerCase()].filter(Boolean).join(', ')}</T>
              {next.status === 'sent' && next.change_summary ? <View style={{ marginTop: 10 }}><Pill tone="warn" icon="alert-circle" text={`${t.changed}: ${next.change_summary}`} /></View> : null}

            </FadeIn>
          ) : (
            <T style={{ fontFamily: fontHead, fontSize: 27, letterSpacing: -0.6, color: '#FFFFFF', marginTop: 28, marginBottom: 8 }}>{t.noDuty}</T>
          )}
        </ShiftSky>

        <View style={{ paddingHorizontal: 20, paddingTop: next ? 0 : 20 }}>
          {next && (
            <FadeIn delay={80} style={s.shift}>
              <View>
                <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.quiet }}><View style={{ height: 8, borderRadius: 4, backgroundColor: colors.main, width: `${Math.round(progress * 100)}%` }} /></View>
                <View style={[s.between, { marginTop: 10 }]}>
                  {stops.map((x, i) => (
                    <View key={x.label} style={{ alignItems: i === 0 ? 'flex-start' : i === stops.length - 1 ? 'flex-end' : 'center' }}>
                      <T style={{ fontFamily: fontSemi, fontSize: 17 }}>{x.time}</T>
                      <T style={{ color: colors.textSecondary, fontSize: 13.5 }}>{x.label}</T>
                    </View>
                  ))}
                </View>
              </View>

              {current ? (
                <SlideButton label={t.slideToClockOut} onDone={() => router.push({ pathname: '/clock', params: { duty: current.id, kind: 'clock_out' } })} />
              ) : canClockIn ? (
                <SlideButton label={t.slideToClockIn} onDone={() => router.push({ pathname: '/clock', params: { duty: next.id, kind: 'clock_in' } })} />
              ) : (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.tint, borderRadius: 18, paddingHorizontal: 14, minHeight: 52, marginTop: 18 }}>
                  <Ionicons name="time-outline" size={20} color={colors.main} />
                  <T style={{ flex: 1, fontFamily: fontSemi, fontSize: 15, color: colors.main }}>{t.clockFrom(`${dayWord(dubaiDate(new Date(opensAt)), today)} ${dubaiTime(new Date(opensAt))}`)}</T>
                </View>
              )}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 12 }}>
                <Ionicons name={trackLine && trackLine !== t.trackingOn ? 'alert-circle' : 'shield-checkmark-outline'} size={15} color={trackLine && trackLine !== t.trackingOn ? colors.warning : colors.textSecondary} />
                <T style={{ color: trackLine && trackLine !== t.trackingOn ? colors.warning : colors.textSecondary, fontSize: 13, flex: 1 }}>{trackLine ?? t.checksNote}</T>
              </View>
            </FadeIn>
          )}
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
          {current && track?.on && track.dutyId === current.id && (!track.allowed || !track.gps || !track.net || track.waiting > 0) ? (
            <View style={[s.note, { backgroundColor: colors.quiet }]}>
              {!track.allowed ? <Button label={t.openSettings} kind="plain" onPress={() => Linking.openSettings()} />
                : !track.gps ? <Button label={t.turnOnLocation} kind="plain" onPress={() => askToTurnOnLocation()} /> : null}
              {!track.net && <T style={{ fontSize: 15 }}>{t.internetOff}</T>}
              {track.net && track.waiting > 0 && <T style={{ fontSize: 15 }}>{t.trackingWaiting(track.waiting)}</T>}
            </View>
          ) : null}

          {ok ? <View style={{ marginBottom: 14 }}><Pill tone="green" icon="checkmark-circle" text={ok} /></View> : null}
          {next && !current && !report && data?.asks[next.id] && startMs < now ? <AreYouComing duty={next} askedAt={data.asks[next.id]!} onLate={() => setTelling('late')} onCannot={() => setTelling('cannot_come')} /> : null}
          {data?.offers.map((o) => <OfferedShift key={o.id} o={o} onAnswered={(text) => { setOk(text); load(); }} />)}
          {next && report && !current ? <View style={{ marginBottom: 16 }}><ToldOffice report={report} onChange={load} /></View> : null}
          {next && (
            <Shortcuts items={[
              { icon: 'navigate-outline', label: t.directions, onPress: () => Linking.openURL(`geo:${next.hotel_lat},${next.hotel_lng}?q=${next.hotel_lat},${next.hotel_lng}(${encodeURIComponent(next.hotel_name)})`) },
              ...(current ? [{ icon: 'hourglass-outline' as const, label: t.myHours, onPress: () => router.push('/hours') }]
                : [
                  ...(canSayLate(next) ? [{ icon: 'time-outline' as const, label: t.imLate, onPress: () => setTelling('late') }] : []),
                  ...(canSayCannotCome(next) ? [{ icon: 'close-outline' as const, label: t.cantCome, warn: true, onPress: () => setTelling('cannot_come') }] : []),
                ]),
              { icon: 'chatbubble-ellipses-outline', label: t.message, onPress: () => router.push({ pathname: '/chat', params: { kind: 'office' } }) },
            ]} />
          )}

          {unconfirmed.length > 0 && (
            <View style={s.confirm}>
              <View style={{ flex: 1 }}>
                <T style={{ fontFamily: fontHead, fontSize: 20, color: '#FFFFFF' }}>{t.toConfirm(unconfirmed.length)}</T>
                <T style={{ color: '#FFFFFF', fontSize: 14.5, marginTop: 2 }}>{t.toConfirmNote}</T>
              </View>
              <SmallButton kind="light" label={unconfirmed.length > 1 ? t.confirmAll : t.confirm} busy={confirming} onPress={confirmAll} />
            </View>
          )}

          {data?.paper && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: data.paper.left <= 7 ? colors.warningSoft : colors.sunSoft, borderRadius: 24, padding: 16, marginTop: 18 }}>
              <View style={{ flex: 1 }}>
                <T style={{ fontFamily: fontSemi, fontSize: 16, color: data.paper.left <= 7 ? colors.warning : colors.sun }}>{t.paperRunsOut(data.paper.name, data.paper.left)}</T>
                <T style={{ fontSize: 14.5, marginTop: 1 }}>{t.papersNote}</T>
              </View>
              <SmallButton icon="camera" label={t.sendWord} onPress={() => router.push({ pathname: '/new-paper', params: { type: data.paper!.type } })} />
            </View>
          )}

          {facts.length > 0 && (
            <ListCard style={{ marginTop: 18, marginBottom: 0 }}>
              {facts.map((f, i) => (
                <View key={f.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 13, paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderTopColor: colors.quiet }}>
                  <Ionicons name={f.icon} size={20} color={colors.main} />
                  <T style={{ color: colors.textSecondary, fontSize: 14.5 }}>{f.label}</T>
                  <T style={{ fontFamily: fontSemi, fontSize: 14.5, flex: 1, textAlign: 'right' }}>{f.value}</T>
                </View>
              ))}
            </ListCard>
          )}

          <SectionLabel style={{ marginTop: 20 }}>{t.next7}</SectionLabel>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {week.map(({ date, duty }) => (
              <Pressable key={date} accessibilityRole="button" accessibilityLabel={`${longDay(date)}, ${duty ? `${dubaiTime(duty.starts_at)} ${duty.hotel_name}` : t.off}`} disabled={!duty} onPress={() => duty && router.push(`/duty/${duty.id}`)}
                style={[s.day, date === today && duty ? { backgroundColor: colors.main } : duty ? { backgroundColor: colors.tint } : null]}>
                <T style={{ fontSize: 13, color: date === today && duty ? '#FFFFFF' : colors.textSecondary }}>{WEEKDAY_SHORT[isoWeekday(date) - 1]!}</T>
                <T style={{ fontFamily: fontHead, fontSize: 19, color: date === today && duty ? '#FFFFFF' : colors.text }}>{String(Number(date.slice(8)))}</T>
                <T style={{ fontFamily: duty ? fontSemi : undefined, fontSize: 12.5, color: date === today && duty ? '#FFFFFF' : duty ? colors.main : colors.textSecondary }}>{duty ? dubaiTime(duty.starts_at) : t.off}</T>
              </Pressable>
            ))}
          </View>

          <View style={{ flexDirection: 'row', gap: 10, marginTop: 18 }}>
            {data?.pay && (
              <Pressable accessibilityRole="button" onPress={() => router.push('/pay')} style={[s.tile, { flex: 1.3, backgroundColor: colors.goodSoft }]}>
                <T style={s.tileLabel}>{t.nextPayBy(formatDate(data.pay.due_on).replace(/ \d{4}$/, ''))}</T>
                <T style={s.tileBig}>{`AED ${formatAed(data.pay.net_fils)}`}</T>
              </Pressable>
            )}
            <Pressable accessibilityRole="button" onPress={() => router.push('/hours')} style={[s.tile, { flex: 1, backgroundColor: colors.violetSoft }]}>
              <T style={s.tileLabel}>{t.daysWorked}</T>
              <T style={s.tileBig}>{`${data?.days.worked ?? 0} of ${data?.days.planned ?? 0}`}</T>
            </Pressable>
          </View>
          {(data?.owed ?? 0) > 0 && (
            <ListCard style={{ marginTop: 10, marginBottom: 0 }}>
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
      <TellOffice duty={next ?? null} kind={telling} onClose={() => setTelling(null)} onDone={() => { setTelling(null); load(); }} />
    </>
  );
}

const s = StyleSheet.create({
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  note: { borderRadius: 18, padding: 14, marginBottom: 12 },
  shift: { backgroundColor: colors.card, borderRadius: 26, padding: 18, marginTop: -54, marginBottom: 16, borderWidth: 1, borderColor: colors.line },
  confirm: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.main, borderRadius: 24, padding: 16, paddingLeft: 18, marginTop: 18 },
  day: { flex: 1, borderRadius: 16, alignItems: 'center', paddingVertical: 9, gap: 1 },
  tile: { borderRadius: 24, padding: 16 },
  tileLabel: { color: colors.text, fontSize: 13.5 },
  tileBig: { fontFamily: fontHead, fontSize: 23, letterSpacing: -0.5, marginTop: 6, color: colors.text },
});
