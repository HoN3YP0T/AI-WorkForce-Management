import { PROBLEM_LABELS, attendanceHotels, attendanceProblems, signOffAll, type AttendanceHotel, type AttendanceProblem, type AttendanceProblemKind } from '@workforce/api';
import { DarkTitle, DarkTop, IconButton, ListCard, ListRow, Message, SectionLabel, Segments, Sheet, SmallButton, T, fontHead, fontSemi, onDark, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { addDays, dubaiTime, dubaiToday, longDay, minutesText } from '@workforce/validation';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, View } from 'react-native';
import { ClockForThem } from '../../components/clock-for-them';
import { callPhone } from '../../components/replace-sheet';

const KINDS: AttendanceProblemKind[] = ['not_arrived', 'no_clock_out', 'absent', 'late'];
const PAGE = 40;

/** Attendance at every hotel: only the people with a problem, fixed here, and one button to sign all days off. */
export default function Attendance() {
  const { profile } = useAuth();
  const fixer = profile?.role === 'owner' || profile?.role === 'operations';
  const [date, setDate] = useState(dubaiToday());
  const [hotels, setHotels] = useState<AttendanceHotel[] | null>(null);
  const [problems, setProblems] = useState<AttendanceProblem[]>([]);
  const [kind, setKind] = useState<AttendanceProblemKind | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [fixing, setFixing] = useState<AttendanceProblem | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const today = dubaiToday();
  const yesterday = addDays(today, -1);

  const load = useCallback(async () => {
    try {
      const [h, p] = await Promise.all([attendanceHotels(supabase(), date), attendanceProblems(supabase(), date)]);
      setHotels(h); setProblems(p); setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [date]);
  useFocusEffect(useCallback(() => { setShown(PAGE); load(); }, [load]));

  const count = (k: AttendanceProblemKind) => problems.filter((x) => x.problem === k).length;
  const view = kind ?? KINDS.find((k) => count(k) > 0) ?? 'not_arrived';
  const list = problems.filter((x) => x.problem === view);
  const duties = (hotels ?? []).reduce((a, h) => a + h.duties, 0);
  const inNow = (hotels ?? []).reduce((a, h) => a + h.clocked_in, 0);
  const unsigned = (hotels ?? []).filter((h) => !h.signed_to || h.signed_to < yesterday);

  const signAll = async () => {
    setBusy(true);
    try {
      const r = await signOffAll(supabase(), yesterday);
      setOk(`${r.done} ${r.done === 1 ? 'hotel' : 'hotels'} signed off up to yesterday.`);
      setLeft(r.left.map((x) => `${x.hotel}: ${x.reason}`));
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setAsking(false); setBusy(false);
  };

  return (
    <>
      <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={{ paddingBottom: 40 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
        <DarkTop>
          <DarkTitle title="Attendance" sub={date === today ? `Today, ${longDay(date)}` : longDay(date)} onBack={() => router.back()}
            right={<View style={{ flexDirection: 'row', gap: 8 }}>
              <IconButton dark icon="chevron-back" label="Day before" onPress={() => { setHotels(null); setDate(addDays(date, -1)); }} />
              {date < today ? <IconButton dark icon="chevron-forward" label="Next day" onPress={() => { setHotels(null); setDate(addDays(date, 1)); }} /> : null}
            </View>} />
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 16 }}>
            <T style={{ fontFamily: fontHead, fontSize: 48, lineHeight: 54, letterSpacing: -1.5, color: colors.highlight }}>{inNow.toLocaleString('en-US')}</T>
            <T style={{ fontFamily: fontSemi, fontSize: 16, color: '#FFFFFF', flex: 1 }}>{`of ${duties.toLocaleString('en-US')} clocked in`}</T>
          </View>
          <View style={{ height: 10, borderRadius: 5, backgroundColor: onDark.fill, overflow: 'hidden', marginTop: 8, marginBottom: 16 }}>
            <View style={{ height: 10, borderRadius: 5, backgroundColor: colors.highlight, width: `${duties ? (inNow / duties) * 100 : 0}%` }} />
          </View>
          <Segments dark value={view} onChange={(k) => { setKind(k); setShown(PAGE); }} options={KINDS.map((k) => ({ value: k, label: `${PROBLEM_LABELS[k]} ${count(k)}` }))} />
        </DarkTop>
        <View style={{ padding: 20 }}>
          <Message error={error} ok={ok} />
          {left.map((x) => <T key={x} style={{ color: colors.warning, fontSize: 14.5, marginBottom: 4 }}>{x}</T>)}
          {!hotels && !error && <ActivityIndicator color={colors.main} style={{ paddingVertical: 50 }} />}
          {hotels && fixer && unsigned.length > 0 && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 16, marginBottom: 12 }}>
              <View style={{ flex: 1 }}>
                <T style={{ fontFamily: fontSemi, fontSize: 16 }}>{`${unsigned.length} hotels to sign off`}</T>
                <T style={{ color: colors.textSecondary, fontSize: 14 }}>Up to yesterday, for salaries and invoices</T>
              </View>
              <SmallButton label="Sign off all" onPress={() => { setOk(null); setLeft([]); setAsking(true); }} />
            </View>
          )}
          {hotels && (
            <>
              <SectionLabel>{`${PROBLEM_LABELS[view]} · ${list.length}`}</SectionLabel>
              {list.length === 0 && <T style={{ color: colors.textSecondary }}>{view === 'not_arrived' ? 'Everyone due so far has clocked in.' : 'Nobody on this day.'}</T>}
              {list.slice(0, shown).map((x) => (
                <View key={x.duty_id} style={{ backgroundColor: colors.card, borderRadius: 20, borderWidth: 1, borderColor: colors.line, padding: 14, marginBottom: 8 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <View style={{ flex: 1 }}>
                      <T style={{ fontFamily: fontSemi, fontSize: 16 }}>{x.full_name}</T>
                      <T style={{ color: colors.textSecondary, fontSize: 14 }}>{`${x.hotel_short}, ${dubaiTime(x.starts_at)} to ${dubaiTime(x.ends_at)}`}</T>
                      {x.clock_in_at ? <T style={{ fontSize: 14, color: view === 'late' ? colors.warning : colors.textSecondary }}>{`In ${dubaiTime(x.clock_in_at)}${view === 'late' ? `, ${minutesText(x.late_minutes)} late` : ''}`}</T> : null}
                    </View>
                    <SmallButton kind="quiet" icon="call-outline" label="" onPress={() => callPhone(x.phone)} />
                    {fixer && !x.locked && view !== 'late' ? <SmallButton label={view === 'no_clock_out' ? 'Clock out' : 'Clock in'} onPress={() => setFixing(x)} /> : null}
                  </View>
                </View>
              ))}
              {list.length > shown && <SmallButton kind="quiet" label={`Show more, ${list.length - shown} left`} onPress={() => setShown(shown + PAGE)} />}
              <SectionLabel style={{ marginTop: 18 }}>Hotels</SectionLabel>
              <ListCard>
                {hotels.filter((h) => h.duties > 0).sort((a, b) => b.not_arrived + b.absent + b.no_clock_out - a.not_arrived - a.absent - a.no_clock_out || a.hotel_name.localeCompare(b.hotel_name)).map((h, i) => {
                  const bad = h.not_arrived + h.absent + h.no_clock_out;
                  return <ListRow key={h.hotel_id} first={i === 0} label={h.hotel_name} value={`${h.clocked_in}/${h.duties}`} tone={bad ? 'warn' : undefined}
                    note={bad ? [h.not_arrived ? `${h.not_arrived} not arrived` : '', h.absent ? `${h.absent} absent` : '', h.no_clock_out ? `${h.no_clock_out} no clock-out` : ''].filter(Boolean).join(', ') : h.start_later ? `${h.start_later} start later` : 'All in'}
                    onPress={() => router.push({ pathname: '/roster', params: { hotel: h.hotel_id, date } })} />;
                })}
              </ListCard>
            </>
          )}
        </View>
      </ScrollView>
      <Sheet open={!!fixing} onClose={() => setFixing(null)} title={fixing?.full_name ?? ''} sub={fixing ? `${fixing.hotel_short}, ${dubaiTime(fixing.starts_at)} to ${dubaiTime(fixing.ends_at)}` : ''}>
        {fixing && <ClockForThem dutyId={fixing.duty_id} name={fixing.full_name} field={fixing.problem === 'no_clock_out' ? 'clock_out_at' : 'clock_in_at'} dutyStartsAt={fixing.starts_at}
          onDone={(m) => { setFixing(null); setOk(m); load(); }} onCancel={() => setFixing(null)} />}
      </Sheet>
      <Sheet open={asking} onClose={() => setAsking(false)} title={`Sign off ${unsigned.length} hotels?`} sub="Every day up to yesterday, at each hotel that is ready. After this, those days can no longer be corrected.">
        <SmallButton label="Sign off" busy={busy} onPress={signAll} />
      </Sheet>
    </>
  );
}
