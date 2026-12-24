import { markThreadRead, officeThreads, replyMessage, threadMessages, type ChatMessage, type Thread } from '@workforce/api';
import { Button, Input, Loading, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { dubaiDate, dubaiTime, formatDate } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

/** One conversation with a staff member, and a reply. */
export default function ThreadScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [th, setTh] = useState<Thread | null>(null);
  const [msgs, setMsgs] = useState<ChatMessage[] | null>(null);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const db = supabase();
    const [all, m] = await Promise.all([officeThreads(db, 200), threadMessages(db, id)]);
    setTh(all.find((x) => x.thread_id === id) ?? null);
    setMsgs(m);
    if (m.some((x) => !x.from_office && !x.read_at)) await markThreadRead(db, id);
  }, [id]);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);

  if (!msgs && !error) return <Loading />;
  return (
    <Screen>
      <Title sub={th?.kind === 'private_owner' ? '🔒 Private report to the owner' : `Staff no ${th?.staff_no ?? ''}`}>{th?.full_name ?? 'Messages'}</Title>
      {msgs?.map((m) => (
        <View key={m.id} style={{ alignSelf: m.from_office ? 'flex-end' : 'flex-start', maxWidth: '85%', marginBottom: 10 }}>
          <View style={{ backgroundColor: m.from_office ? colors.main : colors.card, borderRadius: 20, padding: 14 }}>
            <T style={{ color: m.from_office ? '#fff' : colors.text, fontSize: 17 }}>{m.body}</T>
          </View>
          <T style={{ color: colors.textSecondary, fontSize: 14, marginTop: 2, textAlign: m.from_office ? 'right' : 'left' }}>
            {`${m.from_office ? 'Office' : th?.full_name.split(' ')[0] ?? ''}, ${formatDate(dubaiDate(m.created_at)).replace(/ \d{4}$/, '')} ${dubaiTime(m.created_at)}`}
          </T>
        </View>
      ))}
      <Input label="Reply" value={body} onChangeText={setBody} multiline maxLength={2000} style={{ minHeight: 96, textAlignVertical: 'top', paddingTop: 12, backgroundColor: colors.card, borderRadius: 16, paddingHorizontal: 16, fontSize: 17, borderWidth: 1.5, borderColor: colors.line }} />
      <Message error={error} />
      <Button label="Send reply" busy={busy} disabled={!body.trim()} onPress={async () => {
        setBusy(true);
        setError(null);
        try { await replyMessage(supabase(), id, body); setBody(''); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
        setBusy(false);
      }} />
      <Button label="Back" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
