import { listHolidays, myLeave, type Holiday, type MyLeave } from '@workforce/api';
import { Button, Card, Loading, Message, Row, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { daysBetween, dubaiToday, formatDate } from '@workforce/validation';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';

const trim = (n: number) => String(Math.round(n * 10) / 10);

/** Leave balance: days left, what was used this year, and the next public holidays. */
export default function Balance() {
  const [types, setTypes] = useState<MyLeave[] | null>(null);
  const [hol, setHol] = useState<Holiday[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const db = supabase();
    const y = Number(dubaiToday().slice(0, 4));
    Promise.all([myLeave(db), listHolidays(db, y), listHolidays(db, y + 1)])
      .then(([t, a, b]) => { setTypes(t); setHol([...a, ...b]); }).catch((e) => setError(e.message));
  }, []);
  if (!types && !error) return <Loading />;
  const today = dubaiToday();
  const next = hol.filter((h) => h.on_date >= today).slice(0, 4);
  const annual = types?.find((x) => x.code === 'annual');
  return (
    <Screen>
      <Title sub="This year">Leave balance</Title>
      <Message error={error} />
      {annual && (
        <Card dark>
          <T style={{ color: colors.highlight, fontWeight: '600' }}>Annual leave left</T>
          <T style={{ color: '#FFFFFF', fontSize: 40, fontWeight: '700' }}>{`${trim((annual.balance ?? 0) - annual.waiting_days)} days`}</T>
          {annual.waiting_days > 0 ? <T style={{ color: '#FFFFFF' }}>{`${trim(annual.waiting_days)} days waiting for approval`}</T> : null}
        </Card>
      )}
      <Card>
        {types?.map((x) => (
          <Row key={x.code} label={x.name}
            value={x.uses_balance ? `${trim(x.used_this_year)} used, ${trim(x.balance ?? 0)} left` : `${trim(x.used_this_year)} used${x.yearly_days ? ` of ${x.yearly_days}` : ''}`} />
        ))}
      </Card>
      <Card>
        <T style={{ fontWeight: '700', fontSize: 18, marginBottom: 4 }}>Next public holidays</T>
        {next.map((h) => <Row key={h.id} label={`${formatDate(h.on_date)}, ${h.name}`} value={`in ${daysBetween(today, h.on_date)} days`} />)}
        {next.length === 0 && <T style={{ color: colors.textSecondary }}>None added yet.</T>}
        <T style={{ color: colors.textSecondary, marginTop: 6 }}>Working on a public holiday is paid extra.</T>
      </Card>
      <Button label="Ask for leave" onPress={() => router.push('/leave')} />
      <Button label="Back" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
