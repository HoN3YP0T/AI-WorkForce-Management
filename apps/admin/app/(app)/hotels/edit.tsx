import { getHotel, saveHotel, setHotelActive, type Hotel } from '@workforce/api';
import { Button, Input, Loading, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { hotelInputSchema } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';

/** Add a hotel, or change one. Owner and operations. */
export default function EditHotel() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [h, setH] = useState<Hotel | null>(null);
  const [v, setV] = useState({ name: '', short_name: '', address: '', where: '', clock_radius_m: '150', contact_name: '', contact_phone: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(!id);
  useEffect(() => {
    if (!id) return;
    getHotel(supabase(), id).then((x) => {
      if (!x) throw new Error('Hotel not found');
      setH(x);
      setV({ name: x.name, short_name: x.short_name, address: x.address ?? '', where: `${x.lat}, ${x.lng}`,
        clock_radius_m: String(x.clock_radius_m), contact_name: x.contact_name ?? '', contact_phone: x.contact_phone ?? '' });
      setReady(true);
    }).catch((e) => setError(e.message));
  }, [id]);
  if (!ready) return error ? <Screen><Message error={error} /></Screen> : <Loading />;
  const set = (k: keyof typeof v) => (x: string) => setV({ ...v, [k]: x });

  return (
    <Screen>
      <Title sub={h ? h.short_name : 'Hotel or restaurant'}>{h ? 'Edit hotel' : 'Add hotel'}</Title>
      <Input label="Name" value={v.name} onChangeText={set('name')} placeholder="Marina Crest Hotel" />
      <Input label="Short name (on the roster)" value={v.short_name} onChangeText={set('short_name')} placeholder="Marina Crest" />
      <Input label="Address (optional)" value={v.address} onChangeText={set('address')} />
      <Input label="Location for clock-in (latitude, longitude)" value={v.where} onChangeText={set('where')} placeholder="25.0805, 55.1403" keyboardType="numbers-and-punctuation" />
      <T style={{ color: colors.textSecondary, marginTop: -8, marginBottom: 16 }}>In Google Maps, press and hold the hotel's entrance, then copy the numbers shown at the top.</T>
      <Input label="Staff can clock in within (metres)" value={v.clock_radius_m} onChangeText={set('clock_radius_m')} keyboardType="number-pad" />
      <Input label="Contact person (optional)" value={v.contact_name} onChangeText={set('contact_name')} />
      <Input label="Contact phone (optional)" value={v.contact_phone} onChangeText={set('contact_phone')} keyboardType="phone-pad" />
      <Message error={error} />
      <Button label={h ? 'Save changes' : 'Add hotel'} busy={busy} onPress={async () => {
        setError(null);
        const [lat, lng] = v.where.split(',').map((x) => x.trim());
        const parsed = hotelInputSchema.safeParse({ ...v, lat, lng });
        if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the form'); return; }
        if (!lat || !lng) { setError('Write the location as two numbers with a comma, like 25.0805, 55.1403'); return; }
        setBusy(true);
        try {
          const newId = await saveHotel(supabase(), parsed.data, h?.id);
          if (h) router.back(); else router.replace(`/hotels/${newId}`);
        } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
      }} />
      {h && (
        <Button label={h.active ? 'Stop supplying this hotel' : 'Supply this hotel again'} kind="quiet" onPress={async () => {
          try { await setHotelActive(supabase(), h.id, !h.active); router.back(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
        }} />
      )}
      <Button label="Cancel" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
