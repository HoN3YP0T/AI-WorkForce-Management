import { coverDuty, coverOptions, coverStart, offerCover, type ControlMissing, type CoverOption } from '@workforce/api';
import { Avatar, Message, Segments, Sheet, SmallButton, T, fontSemi, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { dubaiTime } from '@workforce/validation';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, View } from 'react-native';

export const callPhone = (phone: string) => Linking.openURL(`tel:${phone.replace(/\s/g, '')}`);

/** The best free people for a shift someone is missing from. One tap gives it to them and tells them. */
export function ReplaceSheet({ m, onClose, onDone }: { m: ControlMissing | null; onClose: () => void; onDone: (text: string) => void }) {
  const [travel, setTravel] = useState(45);
  const [list, setList] = useState<CoverOption[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!m) return;
    setList(null); setError(null); setTravel(45);
    coverOptions(supabase(), m.duty_id, coverStart(m.starts_at)).then(setList).catch((e) => setError(e.message));
  }, [m]);
  if (!m) return null;
  const started = new Date(m.starts_at).getTime() <= Date.now();
  const from = coverStart(m.starts_at, travel);
  const give = async (c: CoverOption) => {
    setBusy(c.employee_id); setError(null);
    try { await coverDuty(supabase(), m.duty_id, c.employee_id, from); onDone(`${c.full_name} replaces ${m.full_name} at ${m.hotel_short} and was told.`); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  };
  const offer = async () => {
    setBusy('offer'); setError(null);
    try {
      const n = await offerCover(supabase(), m.duty_id);
      if (n) onDone(`Offered to ${n} free ${n === 1 ? 'person' : 'people'}. The first to say yes gets the shift, and you see it here.`);
      else setError('Everyone who is free was already asked.');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  };
  return (
    <Sheet open onClose={onClose} title={`Replace ${m.full_name}`} sub={`${m.job_role}, ${m.hotel_short}, ${dubaiTime(started ? from : m.starts_at)} to ${dubaiTime(m.ends_at)}`}>
      {started && (
        <View style={{ marginBottom: 14 }}>
          <Segments value={travel} onChange={setTravel} options={[15, 45, 90].map((n) => ({ value: n, label: `There in ${n} min` }))} />
        </View>
      )}
      <Message error={error} />
      {!list && !error ? <ActivityIndicator color={colors.main} style={{ paddingVertical: 40 }} /> : null}
      {!!list?.length && (
        <View style={{ backgroundColor: colors.tint, borderRadius: 22, padding: 14, marginBottom: 14, gap: 10 }}>
          <T style={{ fontSize: 15 }}>{m.offered > 0 ? `Already offered to ${m.offered} free ${m.offered === 1 ? 'person' : 'people'}. The first to say yes gets it.` : 'Ask several people at once. The first to say yes gets the shift.'}</T>
          <SmallButton icon="people" label={m.offered > 0 ? 'Ask 5 more' : `Ask the best ${Math.min(5, list.length)}`} busy={busy === 'offer'} disabled={!!busy} onPress={offer} />
        </View>
      )}
      {!!list?.length && <T style={{ fontFamily: fontSemi, color: colors.textSecondary, marginBottom: 8 }}>Or send one person now</T>}
      {list?.map((c, i) => (
        <View key={c.employee_id} style={{ backgroundColor: colors.card, borderRadius: 22, borderWidth: i === 0 ? 2 : 1, borderColor: i === 0 ? colors.main : colors.line, padding: 14, marginBottom: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Avatar name={c.full_name} />
            <View style={{ flex: 1 }}>
              <T style={{ fontFamily: fontSemi, fontSize: 16 }}>{c.full_name}</T>
              <T style={{ color: colors.textSecondary, fontSize: 14 }}>{`${c.times_at_hotel ? `Knows ${m.hotel_short}, ${c.times_at_hotel} shifts` : `First time at ${m.hotel_short}`}. ${Math.round(c.week_minutes / 60)} h this week`}</T>
            </View>
            {i === 0 ? null : <SmallButton kind="quiet" icon="call-outline" label="" onPress={() => callPhone(c.phone)} />}
            {i === 0 ? null : <SmallButton label="Send" busy={busy === c.employee_id} disabled={!!busy} onPress={() => give(c)} />}
          </View>
          {i === 0 && (
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
              <SmallButton kind="quiet" icon="call-outline" label="Call" onPress={() => callPhone(c.phone)} />
              <View style={{ flex: 1 }}><SmallButton label={`Send ${c.full_name.split(' ')[0]}, best match`} busy={busy === c.employee_id} disabled={!!busy} onPress={() => give(c)} /></View>
            </View>
          )}
        </View>
      ))}
      {list?.length === 0 && <T style={{ color: colors.textSecondary, paddingVertical: 12 }}>Nobody with this job is free today and within the hours. Call the hotel, or offer it as an extra shift.</T>}
    </Sheet>
  );
}
