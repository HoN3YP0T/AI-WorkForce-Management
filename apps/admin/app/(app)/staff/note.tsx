import { addWarning, getEmployee, issueFine, type Employee } from '@workforce/api';
import { Button, Input, Loading, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { aedToFils, dubaiToday } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';

/** Give a warning or a fine, with the written reason. A fine is at most 5 days' wages a month (the database checks). */
export default function StaffNote() {
  const { id, kind } = useLocalSearchParams<{ id: string; kind: 'warning' | 'fine' }>();
  const fine = kind === 'fine';
  const [e, setE] = useState<Employee | null>(null);
  const [on, setOn] = useState(dubaiToday());
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { getEmployee(supabase(), id).then(setE).catch((x) => setError(x.message)); }, [id]);
  if (!e && !error) return <Loading />;
  return (
    <Screen>
      <Title sub={e?.full_name}>{fine ? 'Give a fine' : 'Give a warning'}</Title>
      {fine && <T style={{ color: colors.textSecondary, marginBottom: 12 }}>The fine goes into what they owe and is taken from the next salary, within the limits.</T>}
      <Input label="Date (YYYY-MM-DD)" value={on} onChangeText={setOn} />
      {fine && <Input label="Amount (AED)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />}
      <Input label="Reason (they can see it)" value={reason} onChangeText={setReason} multiline />
      <Message error={error} />
      <Button label={fine ? 'Give fine' : 'Give warning'} busy={busy} onPress={async () => {
        setError(null); setBusy(true);
        try {
          if (fine) await issueFine(supabase(), id, on, aedToFils(amount), reason.trim());
          else await addWarning(supabase(), id, on, reason.trim());
          router.back();
        } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
      }} />
      <Button label="Cancel" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
