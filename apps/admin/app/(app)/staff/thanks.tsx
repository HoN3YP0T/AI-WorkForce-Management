import { addCommendation, getEmployee, listHotels, type Employee, type Hotel } from '@workforce/api';
import { Button, Input, Loading, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Chips } from '../../../lib/chips';

/** A thank-you note: good feedback from a hotel or the office. The person is told. */
export default function Thanks() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [e, setE] = useState<Employee | null>(null);
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [hotel, setHotel] = useState<string>('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const db = supabase();
    Promise.all([getEmployee(db, id), listHotels(db, { activeOnly: true })]).then(([emp, h]) => { setE(emp); setHotels(h); }).catch((x) => setError(x.message));
  }, [id]);
  if (!e && !error) return <Loading />;
  return (
    <Screen>
      <Title sub={e?.full_name}>Thank-you note</Title>
      <T style={{ color: colors.textSecondary, marginBottom: 12 }}>They get a notification and see it under My record.</T>
      <Chips label="From (optional)" options={[{ value: '', label: 'The office' }, ...hotels.map((h) => ({ value: h.id, label: h.short_name }))]} value={hotel} onChange={setHotel} />
      <Input label="What they did well" value={note} onChangeText={setNote} multiline placeholder="Guests praised the room service" />
      <Message error={error} />
      <Button label="Send thank-you" busy={busy} onPress={async () => {
        if (note.trim().length < 5) { setError('Write a little more'); return; }
        setBusy(true); setError(null);
        try { await addCommendation(supabase(), id, note.trim(), hotel || null); router.back(); } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
      }} />
      <Button label="Cancel" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
