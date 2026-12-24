import { markDutySeen, myDuties, type MyDuty } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Button, Card, Loading, Message, Row, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { addDays, dubaiTime, dubaiToday, longDay, minutesText } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking } from 'react-native';

const t = strings('en');

/** One duty, with "I have seen this" when it is new or changed. */
export default function DutyDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [d, setD] = useState<MyDuty | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const today = dubaiToday();
    const list = await myDuties(supabase(), addDays(today, -60), addDays(today, 60));
    setD(list.find((x) => x.id === id) ?? null);
  }, [id]);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);

  if (d === undefined && !error) return <Loading />;
  if (!d) return <Screen><Title>{t.duties}</Title><Message error={error ?? 'This duty was cancelled or moved.'} /><Button label="Back" kind="quiet" onPress={() => router.back()} /></Screen>;
  const work = (new Date(d.ends_at).getTime() - new Date(d.starts_at).getTime()) / 60000 - d.break_minutes;

  return (
    <Screen>
      <Title sub={longDay(d.work_date)}>{`${dubaiTime(d.starts_at)} – ${dubaiTime(d.ends_at)}`}</Title>
      {d.status === 'sent' && (
        <Card style={{ backgroundColor: colors.highlight }}>
          <T style={{ fontWeight: '700', fontSize: 18 }}>{d.change_summary ? `${t.changed}: ${d.change_summary}` : 'New duty'}</T>
          <Button label={t.seenThis} busy={busy} onPress={async () => {
            setBusy(true);
            try { await markDutySeen(supabase(), d.id); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
            setBusy(false);
          }} />
        </Card>
      )}
      <Message error={error} />
      <Card>
        <Row label="Hotel" value={d.hotel_name} />
        {d.hotel_address ? <Row label="Address" value={d.hotel_address} /> : null}
        <Row label="Work" value={[d.department, d.area_note].filter(Boolean).join(', ')} />
        <Row label="Hours of work" value={`${minutesText(work)} (break ${d.break_minutes} min)`} />
        <Row label={t.pickup} value={[d.pickup_time, d.pickup_place].filter(Boolean).join(', ') || '—'} />
        <Row label={t.supervisor} value={d.supervisor_name ?? '—'} />
        <Row label={t.uniform} value={d.uniform_note ?? '—'} />
        {d.clock_in_at ? <Row label={t.clockIn} value={dubaiTime(d.clock_in_at)} /> : null}
        {d.clock_out_at ? <Row label={t.clockOut} value={dubaiTime(d.clock_out_at)} /> : null}
      </Card>
      {new Date(d.starts_at).getTime() > Date.now() + 2 * 3600_000 && (
        <Button label={t.askToSwap} kind="plain" onPress={() => router.push({ pathname: '/swap', params: { duty: d.id } })} />
      )}
      {new Date(d.starts_at).getTime() < Date.now() && (
        <Button label={t.fixTime} kind="plain" onPress={() => router.push({ pathname: '/fix', params: { duty: d.id } })} />
      )}
      <Button label="Open the hotel in maps" kind="plain" onPress={() => Linking.openURL(`geo:${d.hotel_lat},${d.hotel_lng}?q=${d.hotel_lat},${d.hotel_lng}(${encodeURIComponent(d.hotel_name)})`)} />
      <Button label="Back" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
