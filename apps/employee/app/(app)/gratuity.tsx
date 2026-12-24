import { myGratuity, type Gratuity } from '@workforce/api';
import { Button, Card, Loading, Message, Row, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { formatAed, formatDate } from '@workforce/validation';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';

/** End-of-service gratuity: years worked and an estimate of what has been earned so far. */
export default function GratuityPage() {
  const [g, setG] = useState<Gratuity | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { myGratuity(supabase()).then(setG).catch((e) => setError(e.message)); }, []);
  if (!g && !error) return <Loading />;
  const years = g ? Number(g.years) : 0;
  return (
    <Screen>
      <Title sub="An estimate, not a payment">End-of-service gratuity</Title>
      <Message error={error} />
      {g && (
        <>
          <Card dark>
            <T style={{ color: colors.highlight, fontWeight: '600' }}>{g.eligible ? 'Earned so far' : 'Starts after your first year'}</T>
            <T style={{ color: '#FFFFFF', fontSize: 38, fontWeight: '700' }}>{`AED ${formatAed(g.eligible ? g.estimate_fils : 0)}`}</T>
            <T style={{ color: '#FFFFFF' }}>{`${years.toFixed(1)} years with the company, since ${formatDate(g.joined_on)}`}</T>
          </Card>
          <Card>
            <Row label="Basic salary" value={`AED ${formatAed(g.basic_fils)} a month`} />
            <Row label="One day's basic" value={`AED ${formatAed(g.daily_fils)}`} />
            <Row label="Days earned" value={String(g.days)} />
          </Card>
          <T style={{ color: colors.textSecondary, marginBottom: 12 }}>
            {`${g.rule.days_first} days of basic salary for each of the first ${g.rule.first_years} years, then ${g.rule.days_after} days a year. Nothing before ${g.rule.min_years} year of work. Only basic salary counts, not allowances. The final amount is worked out when you leave and may be different.`}
          </T>
        </>
      )}
      <Button label="Back" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
