import { OFF_LABEL, offLine, placeLine, trackDay, type TrackDayRow } from '@workforce/api';
import { Button, Card, Loading, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { addDays, dubaiTime, dubaiToday, longDay } from '@workforce/validation';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

function minutesAgo(at: string | null) {
  if (!at) return null;
  const m = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 60_000));
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ${m % 60} min ago`;
}

/** Location during shifts: who is clocked in, where they were last, and how long location or internet was off. */
export default function Shifts() {
  const [date, setDate] = useState(dubaiToday());
  const [rows, setRows] = useState<TrackDayRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const today = dubaiToday();

  const load = useCallback(async () => {
    try {
      setRows(await trackDay(supabase(), date));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [date]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => { const h = setInterval(load, 60_000); return () => clearInterval(h); }, [load]);

  if (!rows && !error) return <Loading />;
  const live = (rows ?? []).filter((r) => r.live);
  const done = (rows ?? []).filter((r) => !r.live);
  const problem = (r: TrackDayRow) => !!r.off_now || r.gps_off_minutes + r.no_location_minutes + r.internet_off_minutes > 0;

  const item = (r: TrackDayRow) => {
    const off = offLine(r);
    const away = r.last_distance_m != null && r.last_distance_m > r.clock_radius_m;
    return (
      <Pressable key={r.duty_id} accessibilityRole="button" onPress={() => router.push(`/track/${r.duty_id}`)}>
        <Card>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <T style={{ fontSize: 19, fontWeight: '600' }}>{r.full_name}</T>
              <T style={{ color: colors.textSecondary }}>
                {`${r.hotel_short}, in ${dubaiTime(r.clock_in_at)}${r.clock_out_at ? `, out ${dubaiTime(r.clock_out_at)}` : ''}`}
              </T>
            </View>
            <T style={{ fontSize: 24 }}>›</T>
          </View>
          {r.off_now ? (
            <T style={{ color: colors.warning, fontWeight: '700', marginTop: 6 }}>{`${OFF_LABEL[r.off_now]} now`}</T>
          ) : null}
          {r.live && !r.off_now ? (
            <T style={{ marginTop: 6, color: away ? colors.warning : colors.text, fontWeight: away ? '700' : '400' }}>
              {`${placeLine(r.last_distance_m, r.clock_radius_m)}${r.last_at ? `, ${minutesAgo(r.last_at)}` : ''}`}
            </T>
          ) : null}
          {off ? <T style={{ marginTop: 4, color: colors.warning }}>{off}</T> : <T style={{ marginTop: 4, color: colors.textSecondary }}>Location on all shift</T>}
        </Card>
      </Pressable>
    );
  };

  return (
    <Screen>
      <Title sub={date === today ? 'Where staff on shift were last, and any time location or internet was off' : longDay(date)}>
        {date === today ? 'On shift now' : 'Shifts'}
      </Title>
      <View style={{ flexDirection: 'row', gap: 10, marginBottom: 12 }}>
        <View style={{ flex: 1 }}><Button label="Today" kind={date === today ? 'main' : 'plain'} onPress={() => setDate(today)} /></View>
        <View style={{ flex: 1 }}><Button label="Yesterday" kind={date === addDays(today, -1) ? 'main' : 'plain'} onPress={() => setDate(addDays(today, -1))} /></View>
      </View>
      <Message error={error} />
      {live.length > 0 && <T style={{ fontWeight: '700', fontSize: 18, marginVertical: 8 }}>{`Clocked in (${live.length})`}</T>}
      {[...live.filter(problem), ...live.filter((r) => !problem(r))].map(item)}
      {done.length > 0 && <T style={{ fontWeight: '700', fontSize: 18, marginVertical: 8 }}>{`Clocked out (${done.length})`}</T>}
      {[...done.filter(problem), ...done.filter((r) => !problem(r))].map(item)}
      {rows?.length === 0 && <T style={{ color: colors.textSecondary }}>Nobody clocked in on this day.</T>}
      <Button label="Back" kind="plain" onPress={() => router.back()} />
    </Screen>
  );
}
