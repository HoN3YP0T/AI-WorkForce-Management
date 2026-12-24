import { myRecord, type Commendation, type RecordItem } from '@workforce/api';
import { Button, Card, Loading, Message, Screen, T, Title, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { formatAed, formatDate } from '@workforce/validation';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';

/** My record: thank-you notes, warnings and fines, so nothing is a surprise. */
export default function RecordPage() {
  const { profile } = useAuth();
  const [r, setR] = useState<{ warnings: RecordItem[]; fines: RecordItem[]; thanks: Commendation[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (profile?.employee_id) myRecord(supabase(), profile.employee_id).then(setR).catch((e) => setError(e.message));
  }, [profile?.employee_id]);
  if (!r && !error) return <Loading />;
  return (
    <Screen>
      <Title sub="Thank-you notes, warnings and fines">My record</Title>
      <Message error={error} />
      {r && (
        <>
          <Card dark>
            <T style={{ color: colors.highlight, fontWeight: '600' }}>{`${r.thanks.length} thank-you ${r.thanks.length === 1 ? 'note' : 'notes'}`}</T>
            <T style={{ color: '#FFFFFF', fontSize: 17 }}>{`${r.warnings.length} ${r.warnings.length === 1 ? 'warning' : 'warnings'} · ${r.fines.length} ${r.fines.length === 1 ? 'fine' : 'fines'}`}</T>
          </Card>
          {r.thanks.map((c) => (
            <Card key={c.id}>
              <T style={{ fontWeight: '700', color: colors.main }}>{`Thank you${c.hotels?.short_name ? `, ${c.hotels.short_name}` : ''}`}</T>
              <T style={{ color: colors.textSecondary }}>{formatDate(c.on_date)}</T>
              <T>{c.note}</T>
            </Card>
          ))}
          {r.warnings.map((w) => (
            <Card key={w.id}>
              <T style={{ fontWeight: '700', color: colors.warning }}>Warning</T>
              <T style={{ color: colors.textSecondary }}>{formatDate(w.on_date)}</T>
              <T>{w.text}</T>
            </Card>
          ))}
          {r.fines.map((f) => (
            <Card key={f.id}>
              <T style={{ fontWeight: '700', color: colors.warning }}>{`Fine, AED ${formatAed(f.amount_fils ?? 0)}`}</T>
              <T style={{ color: colors.textSecondary }}>{formatDate(f.on_date)}</T>
              <T>{f.text}</T>
            </Card>
          ))}
          <T style={{ color: colors.textSecondary, marginBottom: 12 }}>If something here is wrong, message the office or the owner from Help.</T>
        </>
      )}
      <Button label="Back" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
