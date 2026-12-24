import { carryText, getPayslip, payLines, type Payslip } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Button, Card, Loading, Message, Row, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { formatAed, formatDate } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';

const t = strings('en');

/** One payslip, every line. */
export default function PayslipScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [p, setP] = useState<Payslip | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { getPayslip(supabase(), id).then(setP).catch((e) => setError(e.message)); }, [id]);
  if (!p && !error) return <Loading />;
  const carry = p ? carryText(p) : null;
  return (
    <Screen>
      <Title sub={p ? `${p.name}, staff no ${p.staff_no}` : undefined}>{p ? `${t.payslip}, ${p.month_name}` : t.payslip}</Title>
      <Message error={error} />
      {p && (
        <Card>
          {payLines(p, t.housingAndFood).map((l, i) => (
            <Row key={i} label={l.note ? `${l.label} (${l.note})` : l.label} warn={l.sign === '-'}
              value={`${l.sign === '-' ? '− ' : l.sign === '+' ? '+ ' : ''}${formatAed(l.fils)}`} />
          ))}
          <Row label={t.youGot} value={`AED ${formatAed(p.result.net_fils)}`} />
          <T style={{ color: colors.textSecondary, marginTop: 8 }}>{`Paid on ${formatDate(p.paid_at.slice(0, 10))}`}{p.account_last4 ? `, to the ${p.pay_method === 'salary_card' ? 'salary card' : 'account'} ending ${p.account_last4}` : ''}</T>
          {carry && <T style={{ color: colors.textSecondary, marginTop: 6 }}>{carry}</T>}
        </Card>
      )}
      <Button label={t.back} kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
