import { askSwap, myDuties, swapCandidates, type MyDuty } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Button, Card, Input, Loading, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, addDays, dubaiTime, dubaiToday, isoWeekday } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

const t = strings('en');

/** Ask to give one of my duties to a colleague. The office decides. */
export default function Swap() {
  const params = useLocalSearchParams<{ duty?: string }>();
  const [duties, setDuties] = useState<MyDuty[] | null>(null);
  const [duty, setDuty] = useState<string | null>(params.duty ?? null);
  const [people, setPeople] = useState<{ employee_id: string; full_name: string }[] | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const today = dubaiToday();
    myDuties(supabase(), today, addDays(today, 28))
      .then((list) => setDuties(list.filter((d) => new Date(d.starts_at).getTime() > Date.now() + 2 * 3600_000)))
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    setPeople(null);
    setTo(null);
    if (duty) swapCandidates(supabase(), duty).then(setPeople).catch((e) => setError(e.message));
  }, [duty]);

  if (!duties && !error) return <Loading />;
  const chosen = duties?.find((d) => d.id === duty);

  return (
    <Screen>
      <Title>{t.askToSwap}</Title>
      <T style={{ fontWeight: '700', fontSize: 18, marginBottom: 8 }}>{t.chooseDuty}</T>
      {(chosen ? [chosen] : duties ?? []).map((d) => (
        <Pressable key={d.id} accessibilityRole="button" accessibilityState={{ selected: d.id === duty }} disabled={sent}
          onPress={() => setDuty(d.id === duty ? null : d.id)}>
          <Card style={d.id === duty ? { borderWidth: 2, borderColor: colors.main } : undefined}>
            <T style={{ fontWeight: '700', fontSize: 18 }}>{`${d.id === duty ? '✓ ' : ''}${WEEKDAY_SHORT[isoWeekday(d.work_date) - 1]} ${Number(d.work_date.slice(8))}, ${dubaiTime(d.starts_at)} – ${dubaiTime(d.ends_at)}`}</T>
            <T style={{ color: colors.textSecondary }}>{d.hotel_name}</T>
          </Card>
        </Pressable>
      ))}
      {duties?.length === 0 && <T style={{ color: colors.textSecondary }}>{t.noDuty}</T>}

      {duty && (
        <>
          <T style={{ fontWeight: '700', fontSize: 18, marginVertical: 8 }}>{t.chooseColleague}</T>
          {!people && <T style={{ color: colors.textSecondary }}>{t.loading}…</T>}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            {people?.map((p) => (
              <Pressable key={p.employee_id} accessibilityRole="button" accessibilityState={{ selected: p.employee_id === to }} disabled={sent}
                onPress={() => setTo(p.employee_id)}
                style={{ minHeight: 48, paddingHorizontal: 16, borderRadius: 16, justifyContent: 'center', backgroundColor: p.employee_id === to ? colors.main : colors.card }}>
                <T style={{ fontWeight: '600', color: p.employee_id === to ? '#fff' : colors.text }}>{p.full_name}</T>
              </Pressable>
            ))}
          </View>
          {people?.length === 0 && <T style={{ color: colors.textSecondary, marginBottom: 12 }}>{t.noColleague}</T>}
          <Input label={t.note} value={note} onChangeText={setNote} maxLength={300} />
        </>
      )}
      <Message error={error} ok={sent ? t.swapNote : null} />
      <Button label={sent ? t.requestSent : t.sendRequest} kind={sent ? 'highlight' : 'main'} busy={busy} disabled={!duty || !to}
        onPress={async () => {
          if (sent) { router.back(); return; }
          if (!duty || !to) return;
          setBusy(true);
          setError(null);
          try { await askSwap(supabase(), duty, to, note.trim() || undefined); setSent(true); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
          setBusy(false);
        }} />
      <Button label={t.back} kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
