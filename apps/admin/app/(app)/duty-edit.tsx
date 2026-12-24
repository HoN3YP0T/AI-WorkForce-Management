import { dutyClock, fillSuggestions, getDuty, type DutyClock, isPlanningLimit, removeDuty, updateDuty, type Duty, type Suggestion } from '@workforce/api';
import { Button, Input, Loading, Message, SectionLabel, T, fontHead, fontSemi, supabase, useAuth, usePagePadding } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { addDays, dubaiDate, dubaiMoment, dubaiTime, longDay } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { ClockForThem } from '../../components/clock-for-them';

type Mode = null | 'swap' | 'time' | 'clock';
const initials = (n: string) => n.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();
const validTime = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

/** One duty: give it to someone else, change its time, or cancel it. Staff are told each time. */
export default function DutyEdit() {
  const { id, mode: startMode } = useLocalSearchParams<{ id: string; mode?: string }>();
  const pad = usePagePadding();
  const { profile } = useAuth();
  const isOwner = profile?.role === 'owner';
  const plans = profile?.role === 'owner' || profile?.role === 'operations';
  const [duty, setDuty] = useState<Duty | null>(null);
  const [mode, setMode] = useState<Mode>(null);
  const [list, setList] = useState<Suggestion[] | null>(null);
  const [pick, setPick] = useState<Suggestion | null>(null);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [clk, setClk] = useState<DutyClock | null>(null);

  useEffect(() => {
    getDuty(supabase(), id).then((d) => {
      if (!d) throw new Error('This duty was not found.');
      setDuty(d);
      dutyClock(supabase(), d.id).then(setClk).catch(() => setClk(null));
      setStart(dubaiTime(d.starts_at));
      setEnd(dubaiTime(d.ends_at));
    }).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [id]);

  useEffect(() => {
    if (duty && startMode === 'swap' && mode === null) openSwap();
  }, [duty]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!duty) return error ? <View style={[s.page, pad]}><Message error={error} /></View> : <Loading />;
  const name = duty.employees?.full_name ?? 'Nobody';
  const first = name.split(' ')[0];
  const started = new Date(duty.starts_at).getTime() < Date.now();
  const sent = duty.status === 'sent' || duty.status === 'seen';
  const fail = (e: unknown) => setError(e instanceof Error ? (isPlanningLimit(e) ? `${e.message}. Only the owner can go over this, with a written reason.` : e.message) : String(e));

  const openSwap = async () => {
    setMode('swap');
    setError(null);
    if (list) return;
    try {
      const all = await fillSuggestions(supabase(), {
        hotelId: duty.hotel_id, startsAt: duty.starts_at, endsAt: duty.ends_at, breakMinutes: duty.break_minutes,
        jobRoleId: duty.employees?.job_role_id ?? null, outdoor: duty.is_outdoor,
      });
      const others = all.filter((x) => x.employee_id !== duty.employee_id);
      setList(others);
      setPick(others.find((x) => !x.blocked && !x.needs_override) ?? null);
    } catch (e) { fail(e); }
  };

  const giveTo = async () => {
    if (!pick) return;
    setBusy(true);
    setError(null);
    try {
      await updateDuty(supabase(), duty.id, { employee_id: pick.employee_id, override_reason: pick.needs_override ? reason : null });
      setDone(`${pick.full_name} replaces ${first}.${sent ? ` Both are told.` : ''}`);
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  const changeTime = async () => {
    if (!validTime(start) || !validTime(end) || start === end) { setError('Write the times like 07:00 and 16:00.'); return; }
    setBusy(true);
    setError(null);
    const day = duty.work_date;
    const endDay = end <= start ? addDays(day, 1) : day;
    try {
      await updateDuty(supabase(), duty.id, { starts_at: dubaiMoment(day, start), ends_at: dubaiMoment(endDay, end), override_reason: reason.trim() || null });
      setDone(`Time changed to ${start} to ${end}.${sent ? ` ${first} is told and asked to confirm again.` : ''}`);
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  const cancel = () => Alert.alert(
    sent ? `Cancel ${first}'s duty?` : 'Remove this draft duty?',
    sent ? `${first} is told the duty is cancelled. The place shows as empty again.` : 'It was not sent yet, so nobody is told.',
    [{ text: 'Keep it', style: 'cancel' }, { text: sent ? 'Cancel duty' : 'Remove', style: 'destructive', onPress: async () => {
      setBusy(true);
      try { await removeDuty(supabase(), duty); setDone(sent ? `Cancelled. ${first} is told.` : 'Removed.'); } catch (e) { fail(e); } finally { setBusy(false); }
    } }],
  );

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={[s.page, pad]} keyboardShouldPersistTaps="handled">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => router.back()} style={s.back}>
          <Ionicons name="chevron-back" size={20} color={colors.text} />
        </Pressable>
        <T style={{ fontFamily: fontHead, fontSize: 24 }}>Change duty</T>
      </View>
      <View style={s.hero}>
        <T style={{ color: colors.heroText }}>{`${duty.hotels?.name ?? ''} · ${longDay(duty.work_date)}`}</T>
        <T style={{ color: colors.highlight, fontFamily: fontHead, fontSize: 34, marginVertical: 4 }}>{`${dubaiTime(duty.starts_at)} – ${dubaiTime(duty.ends_at)}`}</T>
        <T style={{ color: '#fff', fontFamily: fontSemi }}>{`${name}${duty.department ? ` · ${duty.department}` : ''}`}</T>
        <T style={{ color: colors.heroText, fontSize: 13, marginTop: 2 }}>{duty.status === 'draft' ? 'Not sent yet' : duty.status === 'seen' ? 'Confirmed by staff' : 'Sent, not confirmed yet'}</T>
      </View>

      {done ? (
        <View style={{ gap: 12 }}>
          <Message ok={done} />
          <Button label="Back to the roster" onPress={() => router.back()} />
        </View>
      ) : !plans ? (
        <Message error="Only the owner or operations can change duties." />
      ) : (
        <>
          {started && <Message error="This duty has already started. Changes still go through, but check the clock-in first." />}
          <View style={{ gap: 10, marginTop: 4 }}>
            <Row icon="people-outline" label="Find a replacement" note={`If ${first} is sick or can't come: best free people for this time`} on={mode === 'swap'} onPress={openSwap} />
            <Row icon="time-outline" label="Change the time" note="Same day, new start or end" on={mode === 'time'} onPress={() => { setMode('time'); setError(null); }} />
            {started && sent && !clk?.clock_out_at && (
              <Row icon="finger-print-outline" label={clk?.clock_in_at ? `Clock ${first} out` : `Clock ${first} in`}
                note={clk?.clock_in_at ? `In at ${dubaiTime(clk.clock_in_at)}. For when their phone could not clock out` : 'For when their phone could not clock in'}
                on={mode === 'clock'} onPress={() => { setMode('clock'); setError(null); }} />
            )}
            <Row icon="close-circle-outline" label={sent ? 'Cancel this duty' : 'Remove this draft'} note={sent ? `${first} is told` : 'Nobody is told'} warn onPress={cancel} />
          </View>

          {mode === 'clock' && (
            <ClockForThem dutyId={duty.id} name={name} field={clk?.clock_in_at ? 'clock_out_at' : 'clock_in_at'} dutyStartsAt={duty.starts_at}
              onDone={(msg) => { setMode(null); setDone(msg); dutyClock(supabase(), duty.id).then(setClk).catch(() => {}); }} onCancel={() => setMode(null)} />
          )}
          {mode === 'swap' && (
            <View style={{ marginTop: 16 }}>
              <SectionLabel>{`Replacements for ${first}, free at this time first`}</SectionLabel>
              {!list ? <Loading /> : list.map((x) => {
                const on = pick?.employee_id === x.employee_id;
                return (
                  <Pressable key={x.employee_id} disabled={x.blocked} accessibilityRole="button" accessibilityState={{ selected: on, disabled: x.blocked }}
                    onPress={() => { setPick(x); setReason(''); }} style={[s.sug, on && { borderColor: colors.main }, x.blocked && { opacity: 0.55 }]}>
                    <View style={s.av}><T style={{ fontFamily: fontSemi, color: colors.main }}>{initials(x.full_name)}</T></View>
                    <View style={{ flex: 1 }}>
                      <T style={{ fontFamily: fontSemi }}>{x.full_name}</T>
                      <T style={{ fontSize: 12, color: x.problems.length ? colors.warning : colors.textSecondary }}>{x.reason}</T>
                    </View>
                    <T style={{ color: colors.textSecondary, fontFamily: fontSemi }}>{`${Math.round(x.week_minutes / 60)} h`}</T>
                  </Pressable>
                );
              })}
              {list?.length === 0 && <T style={{ color: colors.textSecondary }}>Nobody else with this job is free then.</T>}
              {pick?.needs_override && (isOwner
                ? <Input label="Over a planning limit. Your reason (kept in the change history)" value={reason} onChangeText={setReason} />
                : <Message error="Over a planning limit. Only the owner can give this, with a written reason." />)}
              <Button label={pick ? `Send to ${pick.full_name.split(' ')[0]} instead` : 'Choose someone'} busy={busy}
                disabled={!pick || (pick.needs_override && (!isOwner || reason.trim().length < 5))} onPress={giveTo} />
            </View>
          )}

          {mode === 'time' && (
            <View style={{ marginTop: 16 }}>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1 }}><Input label="Start (HH:MM)" value={start} onChangeText={setStart} keyboardType="numbers-and-punctuation" maxLength={5} /></View>
                <View style={{ flex: 1 }}><Input label="End (HH:MM)" value={end} onChangeText={setEnd} keyboardType="numbers-and-punctuation" maxLength={5} /></View>
              </View>
              {end && start && end <= start && <T style={{ color: colors.textSecondary, marginBottom: 10 }}>Ends the next morning.</T>}
              {isOwner && <Input label="Reason, only if it goes over a planning limit" value={reason} onChangeText={setReason} />}
              <Button label="Save new time" busy={busy} onPress={changeTime} />
            </View>
          )}
          <Message error={error} />
        </>
      )}
    </ScrollView>
  );
}

function Row({ icon, label, note, onPress, on, warn }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; note: string; onPress: () => void; on?: boolean; warn?: boolean }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={[s.row, on && { borderColor: colors.main }]}>
      <View style={[s.icon, { backgroundColor: warn ? colors.warningSoft : colors.tint }]}>
        <Ionicons name={icon} size={20} color={warn ? colors.warning : colors.main} />
      </View>
      <View style={{ flex: 1 }}>
        <T style={{ fontFamily: fontSemi, color: warn ? colors.warning : colors.text }}>{label}</T>
        <T style={{ fontSize: 13, color: colors.textSecondary }}>{note}</T>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
    </Pressable>
  );
}

const s = StyleSheet.create({
  page: { paddingHorizontal: 20, backgroundColor: colors.background, flexGrow: 1 },
  back: { width: 44, height: 44, borderRadius: 14, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  hero: { backgroundColor: colors.main, borderRadius: 24, padding: 20, marginBottom: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.card, borderRadius: 18, padding: 14, borderWidth: 2, borderColor: 'transparent' },
  icon: { width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  sug: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.card, borderRadius: 18, padding: 12, marginBottom: 8, borderWidth: 2, borderColor: 'transparent' },
  av: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.quiet, alignItems: 'center', justifyContent: 'center' },
});
