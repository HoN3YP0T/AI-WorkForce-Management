import {
  askMissing, autoToday, controlRoom, countsLine, emptyByHotel, homeInsights, insightLine, listNotifications, officeThreads, prepareWeek, remindUnseen, requestsCount, todayByHotel, trackDay,
  type AutoToday, type ControlMissing, type ControlRoom, type HomeInsights, type HotelToday, type RequestCounts, type TrackDayRow,
} from '@workforce/api';
import { Avatar, DarkTitle, DarkTop, IconButton, ListCard, ListRow, Loading, Message, PushCard, SectionLabel, Shortcuts, SkyTop, SkylineChart, SmallButton, T, fontBig, fontHead, fontSemi, loadWithRetry, onDark, supabase, useAuth, useOnAlert } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors, hues } from '@workforce/tokens';
import { WEEKDAY_SHORT, addDays, dubaiDate, dubaiTime, dubaiToday, isoWeekday, longDay, minutesText, rangeText } from '@workforce/validation';
import { router, useFocusEffect, useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { DoneCard } from '../../../components/done-card';
import { Insights, TrendCard } from '../../../components/insights';
import { ReplaceSheet, callPhone } from '../../../components/replace-sheet';

type Data = { room: ControlRoom; hotels: HotelToday[]; unread: number; requests: RequestCounts | null; messages: number; shifts: TrackDayRow[] | null; auto: AutoToday | null };
const greeting = (at: string) => { const h = Number(dubaiTime(at).slice(0, 2)); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
const persons = (n: number) => (n === 1 ? '1 person' : `${n} people`);
/** What was already done about someone who is not there: asked, or their shift offered to others. */
const askedLine = (m: ControlMissing) => [m.asked_at && !m.report ? `Asked at ${dubaiTime(m.asked_at)}, no answer yet` : null,
  m.offered > 0 ? `offered to ${m.offered} free ${m.offered === 1 ? 'person' : 'people'}` : null].filter(Boolean).join(', ').replace(/^o/, 'O');
const short = (h: HotelToday) => Math.max(0, h.posts_needed - h.posts_filled);

/** Today: the whole operation in the hand. What needs someone comes first and is fixed from here. */
export default function Today() {
  const { profile } = useAuth();
  const focused = useIsFocused();
  const office = !!profile && profile.role !== 'supervisor';
  const plans = !!profile && ['owner', 'operations'].includes(profile.role);
  // Location during shifts: owner, HR, operations and supervisors (not the accountant).
  const seesShifts = !!profile && ['owner', 'hr', 'operations', 'supervisor'].includes(profile.role);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [replacing, setReplacing] = useState<ControlMissing | null>(null);
  const [allPeople, setAllPeople] = useState(false);
  const [allHotels, setAllHotels] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [know, setKnow] = useState<HomeInsights | null>(null);
  const page = useRef<ComponentRef<typeof ScrollView>>(null);
  const bodyAt = useRef(0), goneAt = useRef(0);

  const load = useCallback(async () => {
    const db = supabase();
    try {
      const [room, hotels, notes, requests, threads, shifts, auto] = await loadWithRetry(() => Promise.all([
        controlRoom(db), todayByHotel(db), listNotifications(db, 30),
        office ? requestsCount(db) : Promise.resolve(null), office ? officeThreads(db, 80) : Promise.resolve([]),
        seesShifts ? trackDay(db).catch(() => null) : Promise.resolve(null),
        plans ? autoToday(db) : Promise.resolve(null),
      ]));
      setData({ room, hotels, unread: notes.filter((n) => !n.read_at).length, requests, messages: threads.reduce((a, x) => a + x.unread, 0), shifts, auto });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [office, seesShifts, plans]);

  // These change slowly, and the rest of the screen does not wait for them.
  const loadKnow = useCallback(() => homeInsights(supabase()).then(setKnow).catch(() => {}), []);

  // Load on first show as well as on focus: the first screen after opening the app (or after unlock) can miss its
  // focus event while the screens slide in, which left Today loading until you switched tabs and back.
  const lastLoad = useRef(0);
  const loadOnce = useCallback(() => {
    if (Date.now() - lastLoad.current < 2000) return;
    lastLoad.current = Date.now();
    load();
    loadKnow();
  }, [load, loadKnow]);
  useEffect(() => { loadOnce(); }, [loadOnce]);
  useFocusEffect(loadOnce);
  useOnAlert(load);
  useEffect(() => { if (!focused) return; const h = setInterval(load, 45_000); return () => clearInterval(h); }, [load, focused]);
  useEffect(() => { if (!focused) return; const h = setInterval(loadKnow, 5 * 60_000); return () => clearInterval(h); }, [loadKnow, focused]);

  if (!data) {
    return error ? <View style={{ flex: 1, backgroundColor: colors.background }}><DarkTop focused={focused}><DarkTitle title="Today" /></DarkTop><View style={{ padding: 20 }}><Message error={error} /><SmallButton label="Try again" onPress={load} /></View></View> : <Loading />;
  }
  const c = data.room;
  const today = dubaiToday();
  // People missing from a shift today come before those who already say they cannot come tomorrow.
  const later = (m: ControlMissing) => Number(dubaiDate(m.starts_at) > today);
  const gone = c.missing.filter((m) => !m.cover).sort((a, b) => later(a) - later(b));
  const covered = c.missing.length - gone.length;
  const empty = emptyByHotel(c.empty);
  const places = empty.reduce((a, x) => a + x.missing, 0);
  const next = c.days.find((d) => d.date > today && d.sent > 0);
  const unseen = next ? next.sent - next.confirmed : 0;
  const people = allPeople ? gone : gone.slice(0, 4);
  const hotels = [...data.hotels].sort((a, b) => short(b) - short(a) || a.hotel_short.localeCompare(b.hotel_short));
  const tiles = allHotels ? hotels : hotels.slice(0, 9);
  const live = (data.shifts ?? []).filter((x) => x.live);
  const off = live.filter((x) => x.off_now).length;
  const away = live.filter((x) => !x.off_now && x.last_distance_m != null && x.last_distance_m > x.clock_radius_m).length;

  const act = async (name: string, fn: () => Promise<string>) => {
    setBusy(name); setOk(null); setError(null);
    try { const text = await fn(); await load(); setOk(text); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  };
  const remind = () => act('remind', async () => {
    const n = next ? await remindUnseen(supabase(), next.date) : 0;
    return n ? `Asked ${persons(n)} to confirm.` : 'Everyone was already asked in the last 2 hours.';
  });
  const toAsk = gone.filter((m) => m.started && !m.asked_at && !m.report).length;
  const askAll = () => act('ask', async () => { const n = await askMissing(supabase()); return n ? `Asked ${persons(n)} if they are coming.` : 'Everyone was already asked.'; });
  const week = data.auto?.next_week;
  const prepare = () => act('week', async () => {
    const r = await prepareWeek(supabase(), week!.week_start);
    return `Next week is ready: ${r.drafts.toLocaleString('en-US')} shifts planned, ${r.empty} places still empty. Check it and send it.`;
  });

  return (
    <>
      <ScrollView ref={page} style={{ backgroundColor: colors.background }} contentContainerStyle={{ paddingBottom: 28 }}
        refreshControl={<RefreshControl refreshing={refreshing} progressViewOffset={40} onRefresh={async () => { setRefreshing(true); await Promise.all([load(), loadKnow()]); setRefreshing(false); }} />}>
        <SkyTop focused={focused}>
          <DarkTitle title={greeting(c.at)} sub={`${longDay(today)}, ${dubaiTime(c.at)}`}
            right={<IconButton dark icon="notifications-outline" label="Alerts" dot={data.unread > 0} onPress={() => router.push('/notifications')} />} />
          {know ? <T style={{ fontFamily: fontSemi, color: '#FFFFFF', fontSize: 15.5, lineHeight: 21, marginTop: 10 }}>{insightLine(know)}</T> : null}
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', marginTop: 16, marginBottom: 6 }}>
            <View style={{ flex: 1 }}>
              <T style={{ fontFamily: fontBig, fontSize: 82, lineHeight: 82, letterSpacing: -3.5, color: '#FFFFFF' }}>{c.on_shift.toLocaleString('en-US')}</T>
              <T style={{ fontFamily: fontSemi, color: '#FFFFFF', fontSize: 16, marginTop: 2 }}>people at work now</T>
            </View>
            <View style={{ gap: 5, alignItems: 'flex-end' }}>
              {([[`${c.needed ? Math.round((c.filled / c.needed) * 100) : 100}%`, 'filled', false], [String(c.start_later), 'start later', false], [String(gone.length), 'not there', gone.length > 0]] as const).map(([n, l, bad]) => (
                <Pressable key={l} disabled={!bad} accessibilityRole={bad ? 'button' : undefined} onPress={() => page.current?.scrollTo({ y: bodyAt.current + goneAt.current, animated: true })}
                  style={[{ flexDirection: 'row', alignItems: 'baseline', gap: 6, paddingVertical: 3 }, bad ? { backgroundColor: colors.accentStrong, borderRadius: 11, paddingHorizontal: 10, marginRight: -10 } : null]}>
                  <T style={{ fontFamily: fontHead, fontSize: 18, color: '#FFFFFF' }}>{n}</T>
                  <T style={{ fontFamily: fontSemi, color: '#FFFFFF', fontSize: 14.5 }}>{l}</T>
                </Pressable>
              ))}
            </View>
          </View>
          <SkylineChart hours={c.hours} nowHour={c.date === today ? Number(dubaiTime(c.at).slice(0, 2)) : null} />
        </SkyTop>

        <View style={{ paddingHorizontal: 20, paddingTop: 20 }} onLayout={(e) => { bodyAt.current = e.nativeEvent.layout.y; }}>
          <Shortcuts items={plans ? [
            { icon: 'paper-plane', label: 'Send staff', main: true, onPress: () => router.push('/send') },
            { icon: 'mail-open-outline', label: 'Hotel message', onPress: () => router.push('/hotel-message') },
            { icon: 'time-outline', label: 'Attendance', onPress: () => router.push('/attendance') },
            { icon: 'chatbubble-ellipses-outline', label: 'Message', onPress: () => router.push('/message-group') },
          ] : [
            { icon: 'time-outline', label: 'Attendance', main: true, onPress: () => router.push('/attendance') },
            { icon: 'pulse-outline', label: 'Shift check', onPress: () => router.push('/shift-check') },
            { icon: 'document-text-outline', label: 'Hotel report', onPress: () => router.push('/hotel-report') },
          ]} />
          {plans && (
            <Pressable accessibilityRole="button" onPress={() => router.push('/hotel-message')} style={[s.card, { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 16, marginBottom: 0 }]}>
              <View style={{ width: 44, height: 44, borderRadius: 15, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="mail-open-outline" size={21} color={colors.main} /></View>
              <View style={{ flex: 1 }}>
                <T style={{ fontFamily: fontSemi, fontSize: 16.5 }}>Read a hotel’s message</T>
                <T style={{ color: colors.textSecondary, fontSize: 14 }}>Paste it, and the people are ready</T>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
            </Pressable>
          )}
          <View style={{ height: 10 }} />
          <Message error={error} ok={ok} />
          <PushCard title="Let this phone ring when somebody is missing" text="You hear it at once when a person has not come, asks for leave or sends a message. Also when this app is closed." />

          {know ? <Insights x={know} onDone={(text) => { setOk(text); load(); loadKnow(); }} /> : null}

          <View onLayout={(e) => { goneAt.current = e.nativeEvent.layout.y; }} />
          <SectionLabel>{gone.length ? `${gone.length} not there${covered ? `, ${covered} replaced` : ''}` : 'Not there'}</SectionLabel>
          {plans && toAsk > 0 && (
            <View style={{ marginBottom: 10 }}><SmallButton kind="tint" icon="chatbubble-ellipses-outline" busy={busy === 'ask'} disabled={!!busy} label={toAsk === 1 ? 'Ask if they are coming' : `Ask all ${toAsk} if they are coming`} onPress={askAll} /></View>
          )}
          {gone.length === 0 && (
            <View style={[s.card, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
              <Ionicons name="checkmark-circle" size={26} color={colors.main} /><T style={{ fontFamily: fontSemi }}>Everyone due is in</T>
            </View>
          )}
          {people.map((m) => (
            <View key={m.duty_id} style={s.card}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Avatar name={m.full_name} size={46} />
                <View style={{ flex: 1 }}>
                  <T style={{ fontFamily: fontSemi, fontSize: 18 }}>{m.full_name}</T>
                  <T style={{ color: colors.textSecondary, fontSize: 14.5, marginTop: 1 }}>{`${m.job_role}, ${m.hotel_short}, ${dubaiDate(m.starts_at) === today ? '' : 'tomorrow '}${dubaiTime(m.starts_at)} to ${dubaiTime(m.ends_at)}`}</T>
                </View>
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 4, marginTop: 11 }}>
                <View style={s.tag}><T style={{ fontFamily: fontSemi, fontSize: 13, color: colors.warning }}>{m.report === 'cannot_come' ? 'Cannot come' : m.report === 'late' ? `Says ${m.report_minutes} min late` : `${minutesText(m.minutes_late)} late`}</T></View>
                {m.report_note ? <T style={{ fontSize: 15, flexShrink: 1 }}>{`"${m.report_note}"`}</T> : null}
              </View>
              {m.asked_at || m.offered > 0 ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 9 }}>
                  <Ionicons name={m.offered > 0 ? 'people' : 'chatbubble-ellipses'} size={15} color={colors.main} />
                  <T style={{ fontFamily: fontSemi, fontSize: 14, color: colors.main, flex: 1 }}>{askedLine(m)}</T>
                </View>
              ) : null}
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                <View style={{ flex: 1 }}><SmallButton kind="quiet" icon="call-outline" label="Call" onPress={() => callPhone(m.phone)} /></View>
                {plans && <View style={{ flex: 1.4 }}><SmallButton icon="swap-horizontal" label="Replace" onPress={() => { setOk(null); setReplacing(m); }} /></View>}
              </View>
            </View>
          ))}
          {gone.length > 4 && <More label={allPeople ? 'Show fewer' : `Show all ${gone.length}`} onPress={() => setAllPeople(!allPeople)} />}

          {places > 0 && (
            <Pressable accessibilityRole="button" disabled={!plans} onPress={() => router.push({ pathname: '/fill-all', params: { days: '2' } })} style={s.empty}>
              <View style={{ flex: 1 }}>
                <T style={{ fontFamily: fontHead, fontSize: 21, color: '#FFFFFF' }}>{`${places} empty ${places === 1 ? 'place' : 'places'}`}</T>
                <T style={{ color: '#FFFFFF', fontSize: 14.5, marginTop: 3 }}>{`Today and tomorrow, ${empty.length} ${empty.length === 1 ? 'hotel' : 'hotels'}. Most at ${[...empty].sort((a, b) => b.missing - a.missing).slice(0, 2).map((x) => x.hotel_short).join(' and ')}.`}</T>
              </View>
              {plans && <View style={s.go}><T style={{ fontFamily: fontSemi, fontSize: 16, color: colors.main }}>Fill all</T></View>}
            </Pressable>
          )}

          {data.auto && <DoneCard a={data.auto} onSettings={profile?.role === 'owner' ? () => router.push('/settings/automatic') : undefined} />}

          {know ? <><SectionLabel>Last 2 weeks</SectionLabel><TrendCard x={know} /></> : null}

          <SectionLabel>Next 7 days</SectionLabel>
          <View style={[s.card, { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 12 }]}>
            {c.days.map((d) => {
              const missing = d.needed - d.filled;
              const full = d.needed ? d.filled / d.needed : 0;
              return (
                <Pressable key={d.date} accessibilityRole="button" accessibilityLabel={`${longDay(d.date)}, ${missing > 0 ? `${missing} empty` : d.needed ? 'full' : 'nobody sent yet'}${d.drafts ? `, ${d.drafts} not sent` : ''}`}
                  onPress={() => router.push({ pathname: '/roster', params: { date: d.date } })} style={{ alignItems: 'center', flex: 1 }}>
                  <T style={{ fontSize: 13, color: colors.textSecondary }}>{d.date === today ? 'Today' : WEEKDAY_SHORT[isoWeekday(d.date) - 1]!}</T>
                  <View style={[s.tube, !d.needed && { backgroundColor: colors.quiet }]}><View style={{ height: `${Math.round(full * 100)}%`, backgroundColor: d.drafts ? onDark.soft : colors.main, borderRadius: 9 }} /></View>
                  <T style={{ fontFamily: fontSemi, fontSize: 14, color: missing > 0 ? colors.warning : colors.text }}>{missing > 0 ? String(missing) : d.needed ? 'Full' : '–'}</T>
                </Pressable>
              );
            })}
          </View>
          <View style={s.keys}>
            <Dot color={colors.main} text="Sent" /><Dot color={onDark.soft} text="Has drafts to send" /><T style={{ fontSize: 13, color: colors.textSecondary }}>Number: empty places</T>
          </View>

          {week && (week.drafts > 0 || (data.auto?.on.next_week && (week.sent === 0 || week.no_days > 0))) && (
            <View style={s.card}>
              <T style={{ fontFamily: fontSemi, fontSize: 17 }}>{week.no_days ? `Pick next week’s days for ${week.no_days} ${week.no_days === 1 ? 'hotel' : 'hotels'}` : week.drafts ? `Next week is ready: ${week.drafts.toLocaleString('en-US')} shifts` : 'Next week is not planned yet'}</T>
              <T style={{ color: colors.textSecondary, fontSize: 14.5, marginTop: 2, marginBottom: 12 }}>{`${rangeText(week.week_start, addDays(week.week_start, 6))}. ${week.drafts ? (week.no_days ? `The other hotels are ready, ${week.drafts.toLocaleString('en-US')} shifts` : week.empty ? `${week.empty} places still empty` : 'Every place is filled') : week.no_days ? 'Then one tap finds the people' : 'One tap copies this week and fills the gaps'}`}</T>
              {week.no_days ? <SmallButton icon="calendar-outline" label="Pick days" onPress={() => router.push({ pathname: '/schedule', params: { week: week.week_start } })} />
                : week.drafts ? <SmallButton icon="calendar-outline" label="Check and send" onPress={() => router.push({ pathname: '/roster', params: { date: week.week_start } })} />
                : <SmallButton icon="flash" label="Prepare next week" busy={busy === 'week'} disabled={!!busy} onPress={prepare} />}
            </View>
          )}
          {next && unseen > 0 && plans && (
            <View style={[s.card, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
              <View style={{ flex: 1 }}>
                <T style={{ fontFamily: fontSemi, fontSize: 16 }}>{`${unseen} have not confirmed ${longDay(next.date).split(' ')[0]}`}</T>
                <T style={{ color: colors.textSecondary, fontSize: 14, marginTop: 2 }}>{`${next.confirmed} of ${next.sent} have`}</T>
              </View>
              <SmallButton label="Remind" busy={busy === 'remind'} disabled={!!busy} onPress={remind} />
            </View>
          )}
          <ListCard>
            {[
              data.requests ? { icon: 'checkmark-done-outline' as const, label: 'Requests waiting', note: countsLine(data.requests), value: String(data.requests.total), go: () => router.push('/requests') } : null,
              data.auto && data.auto.papers > 0 && profile?.role === 'owner' ? { icon: 'document-attach-outline' as const, label: 'New papers to confirm', note: 'Sent by staff as photos', value: String(data.auto.papers), go: () => router.push('/papers') } : null,
              office && data.messages > 0 ? { icon: 'chatbubbles-outline' as const, label: 'New messages', note: 'From staff', value: String(data.messages), go: () => router.push('/messages') } : null,
              data.shifts ? { icon: 'navigate-outline' as const, label: 'Location on shift', warn: off + away > 0, value: String(live.length), go: () => router.push('/shifts'),
                note: off || away ? [off ? `${off} with location off` : '', away ? `${away} away from the hotel` : ''].filter(Boolean).join(', ') : 'On for everyone' } : null,
              c.blocked.length && !know?.papers ? { icon: 'document-text-outline' as const, label: 'Papers run out before a duty', warn: true, value: String(c.blocked.length), note: c.blocked.slice(0, 2).map((b) => b.full_name).join(', '), go: () => router.push('/expiring') } : null,
            ].filter((x) => x !== null).map((x, i) => <ListRow key={x.label} first={i === 0} icon={x.icon} label={x.label} note={x.note} value={x.value} tone={x.warn ? 'warn' : undefined} onPress={x.go} />)}
          </ListCard>

          <SectionLabel>{`${hotels.length} hotels now`}</SectionLabel>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {tiles.map((h) => {
              const g = short(h);
              return (
                <Pressable key={h.hotel_id} accessibilityRole="button" onPress={() => router.push({ pathname: '/roster', params: { hotel: h.hotel_id, date: today } })}
                  style={[s.tile, { backgroundColor: hues[g >= 3 ? 'coral' : g ? 'sun' : 'green'].soft }]}>
                  <T style={{ fontFamily: fontSemi, fontSize: 13.5 }}>{h.hotel_short}</T>
                  <T style={{ fontFamily: fontHead, fontSize: 17, color: hues[g >= 3 ? 'coral' : g ? 'sun' : 'green'].ink }}>{g ? `${g} short` : 'Full'}</T>
                  <T style={{ fontSize: 12.5 }}>{`${h.clocked_in} in${h.not_arrived ? `, ${h.not_arrived} missing` : ''}`}</T>
                </Pressable>
              );
            })}
          </View>
          {hotels.length > 9 && <View style={{ marginTop: 10 }}><More label={allHotels ? 'Show fewer' : `Show all ${hotels.length} hotels`} onPress={() => setAllHotels(!allHotels)} /></View>}
          {hotels.length === 0 && <T style={{ color: colors.textSecondary }}>No hotels yet.</T>}
        </View>
      </ScrollView>
      <ReplaceSheet m={replacing} onClose={() => setReplacing(null)} onDone={(text) => { setReplacing(null); setOk(text); load(); }} />
    </>
  );
}

function More({ label, onPress }: { label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" onPress={onPress} style={s.more}><T style={{ fontFamily: fontSemi, color: colors.main }}>{label}</T></Pressable>;
}
function Dot({ color, text }: { color: string; text: string }) {
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: color }} /><T style={{ fontSize: 13, color: colors.textSecondary }}>{text}</T></View>;
}

const s = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 16, marginBottom: 10 },
  tag: { backgroundColor: colors.warningSoft, borderRadius: 11, paddingHorizontal: 10, paddingVertical: 5 },
  empty: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.main, borderRadius: 24, padding: 18, marginTop: 4, marginBottom: 10 },
  go: { minHeight: 46, paddingHorizontal: 18, borderRadius: 16, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  tube: { width: 18, height: 64, borderRadius: 9, backgroundColor: colors.warningSoft, justifyContent: 'flex-end', overflow: 'hidden', marginVertical: 7 },
  keys: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4, marginBottom: 14, paddingHorizontal: 4 },
  tile: { width: '31.6%', flexGrow: 1, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 11, gap: 1 },
  more: { minHeight: 46, borderRadius: 16, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
});
