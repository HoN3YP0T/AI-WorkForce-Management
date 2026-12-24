import { cancelMyRequest, describeMyRequest, myRequests, type MyRequest } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Button, Card, Loading, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { StatusTag } from '../../lib/status';

const t = strings('en');

/** Every request I sent (leave, advance, swap, time fix), newest first, with its answer. */
export default function MyRequests() {
  const [list, setList] = useState<MyRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setList(await myRequests(supabase(), 50)); setError(null); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!list && !error) return <Loading />;
  return (
    <Screen>
      <Title>{t.allMyRequests}</Title>
      <Message error={error} />
      {list?.map((r) => (
        <Card key={r.kind + r.id}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
            <T style={{ fontWeight: '600', fontSize: 17, flex: 1 }}>{describeMyRequest(r)}</T>
            <StatusTag status={r.status} />
          </View>
          {r.decision_note ? <T style={{ color: colors.textSecondary, marginTop: 6 }}>{`"${r.decision_note}"`}</T> : null}
          {r.status === 'pending' && (
            <Button label={t.cancelRequest} kind="plain" onPress={async () => {
              try { await cancelMyRequest(supabase(), r.kind, r.id); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
            }} />
          )}
        </Card>
      ))}
      {list?.length === 0 && <T style={{ color: colors.textSecondary }}>{t.noRequests}</T>}
      <Button label={t.back} kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
