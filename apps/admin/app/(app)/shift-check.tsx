import { shiftCheck, type ShiftGroup, type ShiftMissing } from '@workforce/api';
import { Button, Loading, Message, Screen, T, Title, fontHead, fontSemi, supabase, useAuth } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { dubaiTime, minutesText } from '@workforce/validation';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, RefreshControl, ScrollView, View } from 'react-native';
import { ClockForThem } from '../../components/clock-for-them';

/** Shift start check: for each running shift, how many are in, and who is missing. */
export default function ShiftCheck() {
  const { profile } = useAuth();
  const canFix = profile?.role === 'owner' || profile?.role === 'operations';
  const [rows, setRows] = useState<ShiftGroup[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(() => shiftCheck(supabase()).then(setRows).catch((e) => setError(e.message)), []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (!rows && !error) return <Loading />;
  const total = (rows ?? []).reduce((a, r) => a + r.expected, 0);
  const inNow = (rows ?? []).reduce((a, r) => a + r.clocked_in, 0);

  return (
    <ScrollView style={{ backgroundColor: colors.background }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <Screen scroll={false}>
        <Title sub={rows?.length ? `${inNow} of ${total} in across ${rows.length} running ${rows.length === 1 ? 'shift' : 'shifts'}` : 'Shifts running now'}>Shift check</Title>
        <Message error={error} ok={ok} />
        {rows?.map((g) => {
          const full = g.clocked_in === g.expected;
          return (
            <View key={g.hotel_id + g.starts_at} style={{ backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 16, marginBottom: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={{ width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: full ? colors.tint : colors.warningSoft }}>
                  <Ionicons name={full ? 'checkmark-circle' : 'alert-circle'} size={24} color={full ? colors.main : colors.warning} />
                </View>
                <View style={{ flex: 1 }}>
                  <T style={{ fontFamily: fontSemi, fontSize: 16 }}>{`${g.hotel_short} · ${dubaiTime(g.starts_at)} to ${dubaiTime(g.ends_at)}`}</T>
                  <T style={{ color: full ? colors.textSecondary : colors.warning, fontSize: 13 }}>{full ? 'Everyone is in' : `${g.missing.length} not in yet`}</T>
                </View>
                <T style={{ fontFamily: fontHead, fontSize: 24, color: full ? colors.main : colors.warning }}>{`${g.clocked_in}/${g.expected}`}</T>
              </View>
              {g.missing.map((m) => <Missing key={m.duty_id} m={m} startsAt={g.starts_at} canFix={canFix} open={open === m.duty_id}
                onOpen={() => { setOpen(open === m.duty_id ? null : m.duty_id); setOk(null); }}
                onDone={(msg) => { setOpen(null); setOk(msg); load(); }} />)}
            </View>
          );
        })}
        {rows?.length === 0 && <T style={{ color: colors.textSecondary, marginBottom: 12 }}>No shift is running right now.</T>}
        <Button label="Back" kind="quiet" onPress={() => router.back()} />
      </Screen>
    </ScrollView>
  );
}

function Missing({ m, startsAt, canFix, open, onOpen, onDone }: { m: ShiftMissing; startsAt: string; canFix: boolean; open: boolean; onOpen: () => void; onDone: (msg: string) => void }) {
  const first = m.full_name.split(' ')[0];
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: colors.quiet, marginTop: 12, paddingTop: 12 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <T style={{ fontFamily: fontSemi }}>{m.full_name}</T>
        <T style={{ color: colors.warning, fontFamily: fontSemi, fontSize: 13 }}>{`${minutesText(m.minutes_late)} late`}</T>
      </View>
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
        {m.phone ? <View style={{ flex: 1 }}><Button label={`Call ${first}`} kind="plain" onPress={() => Linking.openURL(`tel:${m.phone.replace(/\s/g, '')}`)} /></View> : null}
        {canFix && <View style={{ flex: 1 }}><Button label="Clock in" kind={open ? 'quiet' : 'plain'} onPress={onOpen} /></View>}
        {canFix && <View style={{ flex: 1 }}><Button label="Replace" kind="plain" onPress={() => router.push({ pathname: '/duty-edit', params: { id: m.duty_id, mode: 'swap' } })} /></View>}
      </View>
      {open && <ClockForThem dutyId={m.duty_id} name={m.full_name} field="clock_in_at" dutyStartsAt={startsAt} onDone={onDone} onCancel={onOpen} />}
    </View>
  );
}
