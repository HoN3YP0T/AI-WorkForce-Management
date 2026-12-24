import { askAttendanceFix, myDuties, type MyDuty } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Button, Input, Loading, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { addDays, dubaiDate, dubaiMoment, dubaiTime, dubaiToday, longDay } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

const t = strings('en');

/** Ask the office to fix a clock time (for example a forgotten clock-out). */
export default function Fix() {
  const { duty: dutyId } = useLocalSearchParams<{ duty: string }>();
  const [d, setD] = useState<MyDuty | null | undefined>(undefined);
  const [field, setField] = useState<'clock_in_at' | 'clock_out_at'>('clock_out_at');
  const [time, setTime] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const today = dubaiToday();
    myDuties(supabase(), addDays(today, -15), today).then((l) => {
      const x = l.find((y) => y.id === dutyId) ?? null;
      setD(x);
      if (x) {
        setField(x.clock_in_at ? 'clock_out_at' : 'clock_in_at');
        setTime(dubaiTime(x.clock_in_at ? x.ends_at : x.starts_at));
      }
    }).catch((e) => setError(e.message));
  }, [dutyId]);

  if (d === undefined && !error) return <Loading />;
  if (!d) return <Screen><Title>{t.fixTime}</Title><Message error={error ?? 'Duty not found'} /><Button label={t.back} kind="quiet" onPress={() => router.back()} /></Screen>;

  const send = async () => {
    if (!/^\d{1,2}:\d{2}$/.test(time.trim())) { setError(t.rightTime); return; }
    // A time before the start on a night shift belongs to the next day.
    const startDay = d.work_date;
    let at = dubaiMoment(startDay, time.trim().padStart(5, '0'));
    if (new Date(at).getTime() < new Date(d.starts_at).getTime() - 6 * 3600_000) at = dubaiMoment(addDays(startDay, 1), time.trim().padStart(5, '0'));
    setBusy(true);
    setError(null);
    try { await askAttendanceFix(supabase(), d.id, field, at, reason.trim()); setSent(true); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };

  return (
    <Screen>
      <Title sub={`${longDay(d.work_date)}, ${d.hotel_name}`}>{t.fixTime}</Title>
      <T style={{ color: colors.textSecondary, marginBottom: 12 }}>
        {`${dubaiTime(d.starts_at)} – ${dubaiTime(d.ends_at)}. ${t.clockIn}: ${d.clock_in_at ? dubaiTime(d.clock_in_at) : '—'}. ${t.clockOut}: ${d.clock_out_at ? dubaiTime(d.clock_out_at) + (dubaiDate(d.clock_out_at) !== d.work_date ? ' (+1)' : '') : '—'}.`}
      </T>
      <T style={{ fontWeight: '700', fontSize: 18, marginBottom: 8 }}>{t.fixWhich}</T>
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 14 }}>
        {(['clock_in_at', 'clock_out_at'] as const).map((f) => (
          <Pressable key={f} accessibilityRole="button" accessibilityState={{ selected: f === field }} onPress={() => setField(f)}
            style={{ flex: 1, minHeight: 52, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: f === field ? colors.main : colors.card }}>
            <T style={{ fontWeight: '700', color: f === field ? '#fff' : colors.text }}>{f === 'clock_in_at' ? t.clockIn : t.clockOut}</T>
          </Pressable>
        ))}
      </View>
      <Input label={t.rightTime} value={time} onChangeText={setTime} keyboardType="numbers-and-punctuation" maxLength={5} />
      <Input label={t.whatHappened} value={reason} onChangeText={setReason} maxLength={300} />
      <Message error={error} ok={sent ? t.managerWillAnswer : null} />
      <Button label={sent ? t.requestSent : t.sendRequest} kind={sent ? 'highlight' : 'main'} busy={busy} disabled={!sent && reason.trim().length < 5}
        onPress={() => (sent ? router.back() : send())} />
      <Button label={t.back} kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
