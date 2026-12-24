import { monthName, owedLine, owedSummary, type LedgerKind, type OwedSummary } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Button, Card, Loading, Message, Row, Screen, T, Title, fontHead, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { formatAed, formatDate } from '@workforce/validation';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';

const t = strings('en');
const KIND: Record<LedgerKind, string> = { advance: 'Advance', repayment: 'Paid back', fine: 'Fine', correction: 'Correction' };

/** What I owe the company: the total, the months still to come and the history. */
export default function Owe() {
  const [s, setS] = useState<OwedSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { owedSummary(supabase()).then(setS).catch((e) => setError(e.message)); }, []);
  if (!s && !error) return <Loading />;
  return (
    <Screen>
      <Title>{t.youOweCompany}</Title>
      <Message error={error} />
      {s && (
        <>
          <Card dark>
            <T style={{ color: '#fff', fontFamily: fontHead, fontSize: 44 }}>{`AED ${formatAed(Math.max(0, s.owed_fils))}`}</T>
            <T style={{ color: '#C9D8D4', fontSize: 17, marginTop: 6 }}>{owedLine(s)}</T>
          </Card>
          {s.schedule.length > 0 && (
            <Card>
              <T style={{ fontWeight: '700', fontSize: 18, marginBottom: 4 }}>{t.paymentsLeft}</T>
              {s.schedule.map((x) => <Row key={x.pay_month} label={`${monthName(x.pay_month)} salary`} value={`AED ${formatAed(x.amount_fils)}`} />)}
            </Card>
          )}
          {s.entries.length > 0 && (
            <Card>
              <T style={{ fontWeight: '700', fontSize: 18, marginBottom: 4 }}>{t.history}</T>
              {s.entries.map((e, i) => (
                <Row key={i} label={`${formatDate(e.occurred_on)}, ${KIND[e.kind]}${e.note && e.kind !== 'advance' ? `: ${e.note}` : ''}`}
                  value={`${e.amount_fils < 0 ? '− ' : '+ '}${formatAed(Math.abs(e.amount_fils))}`} />
              ))}
            </Card>
          )}
          {s.owed_fils <= 0 && s.entries.length === 0 && <T style={{ color: colors.textSecondary }}>{t.owesNothing}</T>}
        </>
      )}
      <Button label={t.askForAdvance} kind="plain" onPress={() => router.push('/advance')} />
      <Button label={t.back} kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
