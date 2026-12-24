import { listNotices, type Notice } from '@workforce/api';
import { Button, Card, Loading, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { formatDate } from '@workforce/validation';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';

/** News from the office: transport, housing, holidays and other changes. */
export default function Notices() {
  const [rows, setRows] = useState<Notice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { listNotices(supabase()).then(setRows).catch((e) => setError(e.message)); }, []);
  if (!rows && !error) return <Loading />;
  return (
    <Screen>
      <Title sub="From the office">Notice board</Title>
      <Message error={error} />
      {rows?.map((n) => (
        <Card key={n.id}>
          <T style={{ fontWeight: '700', fontSize: 18 }}>{n.title}</T>
          <T style={{ color: colors.textSecondary, marginBottom: 6 }}>{formatDate(n.created_at.slice(0, 10))}</T>
          <T>{n.body}</T>
        </Card>
      ))}
      {rows?.length === 0 && <T style={{ color: colors.textSecondary }}>No news right now.</T>}
      <Button label="Back" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
