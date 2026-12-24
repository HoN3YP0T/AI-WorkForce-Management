import { OFF_LABEL, mapLink, minutesShort, placeLine, shiftTrack, type ShiftTrack } from '@workforce/api';
import { Button, Card, Loading, Message, Row, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { dubaiTime } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, View } from 'react-native';

/** One shift: last place, every time location or internet was off, and a small distance chart. */
export default function Track() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [d, setD] = useState<ShiftTrack | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => shiftTrack(supabase(), id).then(setD).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); const h = setInterval(load, 60_000); return () => clearInterval(h); }, [load]);

  if (error) return <Screen><Message error={error} /><Button label="Back" kind="plain" onPress={() => router.back()} /></Screen>;
  if (!d) return <Loading />;
  const total = (k: string) => d.off.filter((o) => o.kind === k).reduce((a, o) => a + o.minutes, 0);
  const phone = d.phone?.replace(/\s/g, '');
  // Distance chart: one bar per point; red when outside the clock-in distance.
  const far = Math.max(d.clock_radius_m * 3, ...d.trail.map((p) => p.distance_m ?? 0));

  return (
    <Screen>
      <Title sub={`${d.hotel_name}, duty ${dubaiTime(d.starts_at)} to ${dubaiTime(d.ends_at)}`}>{d.full_name}</Title>
      <Card dark>
        <T style={{ color: colors.heroText }}>{d.live ? 'Last location' : 'Shift finished'}</T>
        <T style={{ color: '#fff', fontSize: 22, fontWeight: '700', marginTop: 4 }}>
          {d.last ? placeLine(d.last.distance_m, d.clock_radius_m) : 'No location yet'}
        </T>
        {d.last && (
          <T style={{ color: colors.heroText, marginTop: 2 }}>
            {`At ${dubaiTime(d.last.at)}${d.last.battery_pct != null ? `, battery ${d.last.battery_pct}%` : ''}`}
          </T>
        )}
        {d.last && <Button kind="plain" label="Open on map" onPress={() => Linking.openURL(mapLink(d.last!.lat, d.last!.lng))} />}
      </Card>
      <Card>
        <Row label="Clock in" value={d.clock_in_at ? dubaiTime(d.clock_in_at) : '—'} />
        <Row label="Clock out" value={d.clock_out_at ? dubaiTime(d.clock_out_at) : d.live ? 'Still on shift' : '—'} />
        <Row label="Location off" value={minutesShort(total('gps_off'))} warn={total('gps_off') > 0} />
        <Row label="No location" value={minutesShort(total('no_location'))} warn={total('no_location') > 0} />
        <Row label="Internet off" value={minutesShort(total('internet_off'))} warn={total('internet_off') > 0} />
        <Row label="Points received" value={`${d.points}, one every ${d.every_minutes} min`} />
      </Card>

      {d.trail.length > 1 && (
        <Card>
          <T style={{ fontWeight: '700', marginBottom: 8 }}>Distance from the hotel</T>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', height: 80, gap: 1 }}>
            {d.trail.map((p) => (
              <View key={p.at} style={{ flex: 1, height: Math.max(3, Math.round(((p.distance_m ?? 0) / far) * 80)),
                backgroundColor: (p.distance_m ?? 0) > d.clock_radius_m ? colors.warning : colors.main, borderRadius: 1 }} />
            ))}
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
            <T style={{ color: colors.textSecondary, fontSize: 14 }}>{dubaiTime(d.trail[0]!.at)}</T>
            <T style={{ color: colors.textSecondary, fontSize: 14 }}>{dubaiTime(d.trail[d.trail.length - 1]!.at)}</T>
          </View>
        </Card>
      )}

      <T style={{ fontWeight: '700', fontSize: 18, marginVertical: 8 }}>{d.off.length ? 'Times off' : 'Location and internet were on all shift'}</T>
      {d.off.map((o) => (
        <Card key={o.kind + o.from}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <T style={{ fontWeight: '700', color: colors.warning }}>{OFF_LABEL[o.kind]}</T>
            <T style={{ fontWeight: '700' }}>{minutesShort(o.minutes)}</T>
          </View>
          <T style={{ marginTop: 2 }}>{`${dubaiTime(o.from)} to ${o.ongoing ? 'now' : dubaiTime(o.to)}`}</T>
          <T style={{ color: colors.textSecondary, marginTop: 2 }}>{o.hint}</T>
        </Card>
      ))}
      <T style={{ color: colors.textSecondary, marginTop: 8 }}>Times are to within a few minutes: the phone sends a point every few minutes.</T>
      {phone ? <Button label={`Call ${d.full_name.split(' ')[0]}`} kind="plain" onPress={() => Linking.openURL(`tel:${phone}`)} /> : null}
      <Button label="Back" kind="plain" onPress={() => router.back()} />
    </Screen>
  );
}
