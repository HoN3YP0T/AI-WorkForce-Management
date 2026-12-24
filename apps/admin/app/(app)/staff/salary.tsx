import { addPayTerms, getEmployee, listPayTerms, type Employee, type PayTerms } from '@workforce/api';
import { Button, Card, Input, Loading, Message, Row, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { aedToFils, dubaiToday, formatAed, formatDate } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';

/** Change salary from a date. The old salary stays for the months before it. Owner, HR, accountant. */
export default function Salary() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [e, setE] = useState<Employee | null>(null);
  const [terms, setTerms] = useState<PayTerms[]>([]);
  const [from, setFrom] = useState(dubaiToday().slice(0, 8) + '01');
  const [basic, setBasic] = useState('');
  const [allow, setAllow] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const db = supabase();
    const [emp, t] = await Promise.all([getEmployee(db, id), listPayTerms(db, id)]);
    setE(emp); setTerms(t);
  }, [id]);
  useEffect(() => { load().catch((x) => setError(x.message)); }, [load]);
  if (!e && !error) return <Loading />;
  return (
    <Screen>
      <Title sub={e?.full_name}>Salary</Title>
      <Card>
        {terms.map((t) => (
          <Row key={t.id} label={`From ${formatDate(t.valid_from)}`} value={`${formatAed(t.basic_fils)} + ${formatAed(t.allowances_fils)}`} />
        ))}
        {terms.length === 0 && <T style={{ color: colors.textSecondary }}>No salary set yet.</T>}
      </Card>
      <Input label="New basic salary (AED a month)" value={basic} onChangeText={setBasic} keyboardType="decimal-pad" />
      <Input label="New allowances (AED a month)" value={allow} onChangeText={setAllow} keyboardType="decimal-pad" />
      <Input label="Starts on (YYYY-MM-DD)" value={from} onChangeText={setFrom} />
      <Message error={error} ok={ok} />
      <Button label="Save new salary" busy={busy} onPress={async () => {
        setError(null); setOk(null);
        try {
          const b = aedToFils(basic); const a = aedToFils(allow || '0');
          if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new Error('Write the date as YYYY-MM-DD');
          setBusy(true);
          await addPayTerms(supabase(), id, { valid_from: from, basic_fils: b, allowances_fils: a });
          setOk(`New salary from ${formatDate(from)}.`); setBasic(''); setAllow('');
          await load();
        } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
      }} />
      <Button label="Back" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
