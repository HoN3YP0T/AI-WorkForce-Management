import { officeThreads, type Thread } from '@workforce/api';
import { Button, Card, Loading, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { dubaiDate, dubaiTime, dubaiToday, formatDate } from '@workforce/validation';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';

/** Messages from staff. Private reports show only for the owner. */
export default function Messages() {
  const [rows, setRows] = useState<Thread[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useFocusEffect(useCallback(() => { officeThreads(supabase(), 80).then(setRows).catch((e) => setError(e.message)); }, []));
  if (!rows && !error) return <Loading />;
  const today = dubaiToday();
  return (
    <Screen>
      <Title>Messages</Title>
      <Message error={error} />
      {rows?.map((th) => (
        <Pressable key={th.thread_id} accessibilityRole="button" onPress={() => router.push(`/thread/${th.thread_id}`)}>
          <Card style={th.unread ? { borderWidth: 2, borderColor: colors.main } : undefined}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
              <T style={{ fontWeight: '700', fontSize: 18, flex: 1 }}>{(th.unread ? '● ' : '') + th.full_name}</T>
              <T style={{ color: colors.textSecondary }}>{dubaiDate(th.last_message_at) === today ? dubaiTime(th.last_message_at) : formatDate(dubaiDate(th.last_message_at)).replace(/ \d{4}$/, '')}</T>
            </View>
            {th.kind === 'private_owner' && <T style={{ color: colors.warning, fontWeight: '600', marginTop: 2 }}>🔒 Private report to the owner</T>}
            <T style={{ color: colors.textSecondary, marginTop: 4 }} >{`${th.last_from_office ? 'You: ' : ''}${th.last_body ?? ''}`.slice(0, 140)}</T>
          </Card>
        </Pressable>
      ))}
      {rows?.length === 0 && <T style={{ color: colors.textSecondary }}>No messages yet.</T>}
      <Button label="Back" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
