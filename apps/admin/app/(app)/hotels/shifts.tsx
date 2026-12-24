import { listShifts, saveShift, type ShiftTemplate } from '@workforce/api';
import { Button, Card, Input, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { SHIFT_KINDS, SHIFT_LABELS, shiftInputSchema, type ShiftKind } from '@workforce/validation';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Chips } from '../../../lib/chips';

/** Shift times used by posts and the roster. Changing a shift changes new duties, not ones already given. */
export default function Shifts() {
  const [rows, setRows] = useState<ShiftTemplate[]>([]);
  const [edit, setEdit] = useState<ShiftTemplate | null>(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<ShiftKind>('morning');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [brk, setBrk] = useState('60');
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => listShifts(supabase()).then(setRows).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const pick = (s: ShiftTemplate | null) => {
    setEdit(s); setOk(null); setError(null);
    setName(s?.name ?? ''); setKind(s?.kind ?? 'morning'); setStart(s?.start_time.slice(0, 5) ?? '');
    setEnd(s?.end_time.slice(0, 5) ?? ''); setBrk(String(s?.break_minutes ?? 60));
  };
  return (
    <Screen>
      <Title sub="Used for posts and on the roster">Shift times</Title>
      <Card style={{ paddingVertical: 4 }}>
        {rows.map((s, i) => (
          <Pressable key={s.id} accessibilityRole="button" onPress={() => pick(s)}
            style={{ paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderColor: colors.quiet, flexDirection: 'row' }}>
            <T style={{ flex: 1, fontSize: 17, fontWeight: edit?.id === s.id ? '700' : '600' }}>{s.name}</T>
            <T style={{ color: colors.textSecondary }}>{`${s.start_time.slice(0, 5)} to ${s.end_time.slice(0, 5)}, ${s.break_minutes} min break`}</T>
          </Pressable>
        ))}
      </Card>
      <T style={{ fontSize: 20, fontWeight: '600', marginBottom: 8 }}>{edit ? `Change ${edit.name}` : 'New shift'}</T>
      <T style={{ color: colors.textSecondary, marginBottom: 12 }}>A shift that ends before it starts ends the next day. Changing times affects duties given from now on, not ones already given.</T>
      <Input label="Name" value={name} onChangeText={setName} placeholder="Split" />
      <Chips label="Kind" options={SHIFT_KINDS.map((k) => ({ value: k, label: SHIFT_LABELS[k] }))} value={kind} onChange={setKind} />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}><Input label="Starts (HH:MM)" value={start} onChangeText={setStart} placeholder="07:00" keyboardType="numbers-and-punctuation" /></View>
        <View style={{ flex: 1 }}><Input label="Ends (HH:MM)" value={end} onChangeText={setEnd} placeholder="16:00" keyboardType="numbers-and-punctuation" /></View>
      </View>
      <Input label="Break (minutes)" value={brk} onChangeText={setBrk} keyboardType="number-pad" />
      <Message error={error} ok={ok} />
      <Button label={edit ? 'Save shift' : 'Add shift'} busy={busy} onPress={async () => {
        setError(null); setOk(null);
        const parsed = shiftInputSchema.safeParse({ name, kind, start_time: start, end_time: end, break_minutes: brk });
        if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the form'); return; }
        setBusy(true);
        try { await saveShift(supabase(), parsed.data, edit?.id); setOk(edit ? 'Shift saved.' : 'Shift added.'); pick(null); await load(); }
        catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
      }} />
      {edit && <Button label="New shift instead" kind="quiet" onPress={() => pick(null)} />}
      <Button label="Back" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
