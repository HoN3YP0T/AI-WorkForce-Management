import { notArrived, type NotArrived } from '@workforce/api';
import { Button, Card, Loading, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { dubaiTime, minutesText } from '@workforce/validation';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, View } from 'react-native';
import { ClockForThem } from '../../components/clock-for-them';

/** Staff not arrived: call them, or fill the post with someone else. */
export default function Late() {
  const [rows, setRows] = useState<NotArrived[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = () => notArrived(supabase()).then(setRows).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);
  if (!rows && !error) return <Loading />;
  return (
    <Screen>
      <Title sub="Duty started, no clock-in yet">Not arrived</Title>
      <Message error={error} ok={ok} />
      {rows?.map((r) => (
        <Card key={r.duty_id}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <T style={{ fontSize: 19, fontWeight: '600' }}>{r.full_name}</T>
              <T style={{ color: colors.textSecondary }}>{`${r.hotel_short}, ${dubaiTime(r.starts_at)}`}</T>
            </View>
            <T style={{ color: colors.warning, fontWeight: '700', fontSize: 17 }}>{`${minutesText(r.minutes_late)} late`}</T>
          </View>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {r.phone ? <View style={{ flex: 1 }}><Button label={`Call ${r.full_name.split(' ')[0]}`} kind="quiet" onPress={() => Linking.openURL(`tel:${r.phone.replace(/\s/g, '')}`)} /></View> : null}
            <View style={{ flex: 1 }}><Button label="Find a replacement" onPress={() => router.push({ pathname: '/duty-edit', params: { id: r.duty_id, mode: 'swap' } })} /></View>
          </View>
          <Button label={`Clock ${r.full_name.split(' ')[0]} in`} kind="quiet" onPress={() => { setOpen(open === r.duty_id ? null : r.duty_id); setOk(null); }} />
          {open === r.duty_id && <ClockForThem dutyId={r.duty_id} name={r.full_name} field="clock_in_at" dutyStartsAt={r.starts_at}
            onDone={(msg) => { setOpen(null); setOk(msg); load(); }} onCancel={() => setOpen(null)} />}
        </Card>
      ))}
      {rows?.length === 0 && <T style={{ color: colors.textSecondary }}>Everyone due so far has clocked in.</T>}
      <Button label="Back" kind="plain" onPress={() => router.back()} />
    </Screen>
  );
}
