import { listExpiring, type ExpiryRow } from '@workforce/api';
import { Button, Card, Loading, Message, Row, Screen, Title, supabase } from '@workforce/mobile';
import { DOC_LABELS, formatDate } from '@workforce/validation';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';

/** Documents that expire in the next 30 days (or have expired). */
export default function Expiring() {
  const [rows, setRows] = useState<ExpiryRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { listExpiring(supabase(), 30).then(setRows).catch((e) => setError(e.message)); }, []);
  if (!rows && !error) return <Loading />;
  return (
    <Screen>
      <Title sub="Next 30 days">Documents to renew</Title>
      <Message error={error} />
      <Card>
        {rows?.map((r) => (
          <Row key={r.id} label={`${r.full_name}, ${DOC_LABELS[r.doc_type]}`} value={r.days_left < 0 ? '⚠ Expired' : formatDate(r.expires_on)} warn={r.days_left <= 7} />
        ))}
      </Card>
      <Button label="Back" kind="plain" onPress={() => router.back()} />
    </Screen>
  );
}
