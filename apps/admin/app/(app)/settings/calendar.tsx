import { addHoliday, addRamadan, deleteHoliday, deleteRamadan, listHolidays, listRamadan, type Holiday, type RamadanPeriod } from '@workforce/api';
import { Button, Card, Input, Message, Screen, T, Title, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { formatDate } from '@workforce/validation';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, View } from 'react-native';

/** Public holidays (work on them is paid extra) and Ramadan dates (shorter working day). Paid months are locked. */
export default function CalendarSettings() {
  const { profile } = useAuth();
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [ramadan, setRamadan] = useState<RamadanPeriod[]>([]);
  const [hDate, setHDate] = useState('');
  const [hName, setHName] = useState('');
  const [rFrom, setRFrom] = useState('');
  const [rTo, setRTo] = useState('');
  const [rHours, setRHours] = useState('6');
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const load = useCallback(async () => {
    const db = supabase();
    const [h, r] = await Promise.all([listHolidays(db), listRamadan(db)]);
    setHolidays(h); setRamadan(r);
  }, []);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);
  if (!profile || !['owner', 'hr'].includes(profile.role)) return <Screen><Message error="Only the owner and HR can change these settings." /></Screen>;
  const run = async (fn: () => Promise<void>, msg: string, reset?: () => void) => {
    setError(null); setOk(null);
    try { await fn(); setOk(msg); reset?.(); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const confirmRemove = (what: string, fn: () => Promise<void>) =>
    Alert.alert(`Remove ${what}?`, 'Months already paid cannot change.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => run(fn, 'Removed.') }]);

  return (
    <Screen>
      <Title sub="Check them each year, as some dates follow the moon">Holidays and Ramadan</Title>
      <Message error={error} ok={ok} />
      <Card>
        <T style={{ fontSize: 20, fontWeight: '600', marginBottom: 8 }}>Public holidays</T>
        {holidays.map((h) => (
          <View key={h.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}>
            <T style={{ flex: 1 }}>{`${formatDate(h.on_date)}, ${h.name}`}</T>
            <Button label="Remove" kind="quiet" onPress={() => confirmRemove(h.name, () => deleteHoliday(supabase(), h.id))} />
          </View>
        ))}
        {holidays.length === 0 && <T style={{ color: colors.textSecondary }}>No holidays yet.</T>}
      </Card>
      <Input label="Holiday date (YYYY-MM-DD)" value={hDate} onChangeText={setHDate} placeholder="2027-12-02" />
      <Input label="Holiday name" value={hName} onChangeText={setHName} placeholder="National Day" />
      <Button label="Add holiday" kind="plain" onPress={() => run(() => addHoliday(supabase(), hDate.trim(), hName.trim()), 'Holiday added.', () => { setHDate(''); setHName(''); })} />
      <Card style={{ marginTop: 16 }}>
        <T style={{ fontSize: 20, fontWeight: '600', marginBottom: 8 }}>Ramadan</T>
        {ramadan.map((r) => (
          <View key={r.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}>
            <T style={{ flex: 1 }}>{`${formatDate(r.starts_on)} to ${formatDate(r.ends_on)}, ${r.daily_hours} hours a day`}</T>
            <Button label="Remove" kind="quiet" onPress={() => confirmRemove('these Ramadan dates', () => deleteRamadan(supabase(), r.id))} />
          </View>
        ))}
        {ramadan.length === 0 && <T style={{ color: colors.textSecondary }}>No Ramadan dates yet.</T>}
      </Card>
      <Input label="First day (YYYY-MM-DD)" value={rFrom} onChangeText={setRFrom} />
      <Input label="Last day (YYYY-MM-DD)" value={rTo} onChangeText={setRTo} />
      <Input label="Working hours a day" value={rHours} onChangeText={setRHours} keyboardType="decimal-pad" />
      <Button label="Add Ramadan dates" kind="plain" onPress={() => run(() => addRamadan(supabase(), rFrom.trim(), rTo.trim(), Number(rHours)), 'Ramadan dates added.', () => { setRFrom(''); setRTo(''); })} />
      <Button label="Back" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
