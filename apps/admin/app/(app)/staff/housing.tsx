import { getEmployee, getHousing, saveHousing, type Employee } from '@workforce/api';
import { Button, Input, Loading, Message, Screen, Title, supabase } from '@workforce/mobile';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';

const EMPTY = { building: '', room: '', area: '', pickup_place: '', pickup_time: '', note: '' };

/** Where the person lives and where the bus picks them up. Owner, HR and operations. */
export default function StaffHousing() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [e, setE] = useState<Employee | null>(null);
  const [v, setV] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const db = supabase();
    Promise.all([getEmployee(db, id), getHousing(db, id)]).then(([emp, h]) => {
      setE(emp);
      if (h) setV({ building: h.building ?? '', room: h.room ?? '', area: h.area ?? '', pickup_place: h.pickup_place ?? '', pickup_time: h.pickup_time ?? '', note: h.note ?? '' });
    }).catch((x) => setError(x.message));
  }, [id]);
  if (!e && !error) return <Loading />;
  const set = (k: keyof typeof EMPTY) => (x: string) => setV({ ...v, [k]: x });
  return (
    <Screen>
      <Title sub={e?.full_name}>Housing and transport</Title>
      <Input label="Building" value={v.building} onChangeText={set('building')} placeholder="Al Quoz staff housing, block 4" />
      <Input label="Room" value={v.room} onChangeText={set('room')} />
      <Input label="Area" value={v.area} onChangeText={set('area')} />
      <Input label="Bus pickup place" value={v.pickup_place} onChangeText={set('pickup_place')} placeholder="Gate 2" />
      <Input label="Usual pickup time" value={v.pickup_time} onChangeText={set('pickup_time')} placeholder="06:15" />
      <Input label="Note (they can see it)" value={v.note} onChangeText={set('note')} />
      <Message error={error} />
      <Button label="Save" busy={busy} onPress={async () => {
        setBusy(true); setError(null);
        try { await saveHousing(supabase(), id, v); router.back(); } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
      }} />
      <Button label="Cancel" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
