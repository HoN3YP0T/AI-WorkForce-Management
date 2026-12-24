import { markThreadRead, myThread, sendMyMessage, type ChatMessage, type ThreadKind } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Button, Input, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { dubaiDate, dubaiTime, formatDate } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

const t = strings('en');

/** A conversation with the office, or a private report to the owner. */
export default function Chat() {
  const { kind = 'office' } = useLocalSearchParams<{ kind: ThreadKind }>();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const other = kind === 'private_owner' ? t.owner : t.office;

  const load = useCallback(async () => {
    const th = await myThread(supabase(), kind);
    setMessages(th?.messages ?? []);
    if (th && th.messages.some((m) => m.from_office && !m.read_at)) await markThreadRead(supabase(), th.id);
  }, [kind]);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);

  return (
    <Screen>
      <Title sub={kind === 'private_owner' ? t.reportOwnerWhy : undefined}>{kind === 'private_owner' ? t.reportOwner : t.messageOffice}</Title>
      {messages.map((m) => (
        <View key={m.id} style={{ alignSelf: m.from_office ? 'flex-start' : 'flex-end', maxWidth: '85%', marginBottom: 10 }}>
          <View style={{ backgroundColor: m.from_office ? colors.card : colors.main, borderRadius: 20, padding: 14 }}>
            <T style={{ color: m.from_office ? colors.text : '#fff', fontSize: 17 }}>{m.body}</T>
          </View>
          <T style={{ color: colors.textSecondary, fontSize: 14, marginTop: 2, textAlign: m.from_office ? 'left' : 'right' }}>
            {`${m.from_office ? other : t.you}, ${formatDate(dubaiDate(m.created_at)).replace(/ \d{4}$/, '')} ${dubaiTime(m.created_at)}`}
          </T>
        </View>
      ))}
      <Input label={t.writeMessage} value={body} onChangeText={setBody} multiline maxLength={2000} style={{ minHeight: 96, textAlignVertical: 'top', paddingTop: 12, backgroundColor: colors.card, borderRadius: 16, paddingHorizontal: 16, fontSize: 17, borderWidth: 1.5, borderColor: colors.line }} />
      <Message error={error} />
      <Button label={t.send} busy={busy} disabled={!body.trim()} onPress={async () => {
        setBusy(true);
        setError(null);
        try { await sendMyMessage(supabase(), kind, body); setBody(''); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
        setBusy(false);
      }} />
      <Button label={t.back} kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
