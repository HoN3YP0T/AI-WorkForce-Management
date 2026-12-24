import { correctAttendance } from '@workforce/api';
import { Button, Input, Message, T, fontSemi, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { dubaiDate, dubaiMoment, dubaiTime } from '@workforce/validation';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

const REASONS = ['Phone problem', 'No internet', 'Forgot to clock in', 'Confirmed by supervisor'];
const validTime = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

/**
 * The office clocks someone in or out when their phone could not.
 * Saved as a correction with a reason, so the record shows who did it and why.
 */
export function ClockForThem({ dutyId, name, field, dutyStartsAt, onDone, onCancel }: {
  dutyId: string; name: string; field: 'clock_in_at' | 'clock_out_at'; dutyStartsAt: string; onDone: (msg: string) => void; onCancel: () => void;
}) {
  const [time, setTime] = useState(dubaiTime(new Date()));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = name.split(' ')[0];
  const verb = field === 'clock_in_at' ? 'in' : 'out';

  const save = async () => {
    if (!validTime(time)) return setError('Write the time as HH:MM, like 07:05.');
    if (reason.trim().length < 5) return setError('Pick or write a reason.');
    // The duty's Dubai date; a time before the start on a night shift means the next day.
    const day = dubaiDate(dutyStartsAt);
    let at = dubaiMoment(day, time);
    if (field === 'clock_out_at' && new Date(at).getTime() < new Date(dutyStartsAt).getTime()) {
      at = new Date(new Date(at).getTime() + 86400000).toISOString();
    }
    setBusy(true);
    setError(null);
    try {
      await correctAttendance(supabase(), dutyId, field, at, reason.trim());
      onDone(`${first} is clocked ${verb} at ${time}. The reason is kept in the record.`);
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^APP_\w+: /, '') : String(e));
    } finally { setBusy(false); }
  };

  return (
    <View style={{ backgroundColor: colors.card, borderRadius: 18, borderWidth: 1, borderColor: colors.line, padding: 14, marginTop: 8 }}>
      <T style={{ fontFamily: fontSemi, fontSize: 16, marginBottom: 8 }}>{`Clock ${first} ${verb}`}</T>
      <Input label="Time (HH:MM)" value={time} onChangeText={setTime} keyboardType="numbers-and-punctuation" maxLength={5} />
      <T style={{ fontSize: 13, color: colors.textSecondary, marginBottom: 6 }}>Why</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
        {REASONS.map((r) => {
          const on = reason === r;
          return (
            <Pressable key={r} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => setReason(r)}
              style={{ paddingHorizontal: 12, minHeight: 40, justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: on ? colors.main : colors.line, backgroundColor: on ? colors.main : colors.card }}>
              <T style={{ fontSize: 13, fontFamily: fontSemi, color: on ? '#FFFFFF' : colors.text }}>{r}</T>
            </Pressable>
          );
        })}
      </View>
      <Input label="Or write the reason" value={REASONS.includes(reason) ? '' : reason} onChangeText={setReason} placeholder="Called him, he is at the hotel" />
      <Message error={error} />
      <Button label={`Clock ${first} ${verb}`} busy={busy} onPress={save} />
      <Button label="Cancel" kind="quiet" onPress={onCancel} />
    </View>
  );
}
