import { payslipsFor, type PayslipRow } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Button, Card, Loading, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { formatAed } from '@workforce/validation';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

const t = strings('en');

/** Old payslips, newest first. */
export default function Payslips() {
  const [list, setList] = useState<PayslipRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { payslipsFor(supabase()).then(setList).catch((e) => setError(e.message)); }, []);
  if (!list && !error) return <Loading />;
  return (
    <Screen>
      <Title>{t.oldPayslips}</Title>
      <Message error={error} />
      {list?.map((p) => (
        <Pressable key={p.id} accessibilityRole="button" onPress={() => router.push(`/payslip/${p.id}`)}>
          <Card>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View>
                <T style={{ fontSize: 18, fontWeight: '600' }}>{p.month_name}</T>
                {!p.seen_at && <T style={{ color: colors.main, fontWeight: '700', marginTop: 2 }}>{t.notOpened}</T>}
              </View>
              <T style={{ fontSize: 18, fontWeight: '700' }}>{`AED ${formatAed(p.net_fils)}  ›`}</T>
            </View>
          </Card>
        </Pressable>
      ))}
      {list?.length === 0 && <T style={{ color: colors.textSecondary }}>{t.noPayslips}</T>}
      <Button label={t.back} kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
