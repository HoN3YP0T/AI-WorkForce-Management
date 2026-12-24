import { listNotices, postNotice, removeNotice, type Notice } from '@workforce/api';
import { Button, Card, Input, Message, Screen, T, Title, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { formatDate } from '@workforce/validation';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert } from 'react-native';

/** Post news for all staff. Each active staff member gets a notification in MyWorkforce. */
export default function Notices() {
  const { profile } = useAuth();
  const [rows, setRows] = useState<Notice[]>([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [until, setUntil] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => listNotices(supabase()).then(setRows).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  if (!profile || !['owner', 'hr', 'operations'].includes(profile.role)) return <Screen><Message error="Only the office can post notices." /></Screen>;
  return (
    <Screen>
      <Title sub="Every staff member sees it in MyWorkforce">Notice board</Title>
      <Input label="Title" value={title} onChangeText={setTitle} placeholder="Bus times change from Sunday" />
      <Input label="Message" value={body} onChangeText={setBody} multiline />
      <Input label="Show until (YYYY-MM-DD, optional)" value={until} onChangeText={setUntil} />
      <Message error={error} ok={ok} />
      <Button label="Post to all staff" busy={busy} onPress={() => {
        setError(null); setOk(null);
        if (title.trim().length < 2 || body.trim().length < 2) { setError('Write a title and a message'); return; }
        if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until.trim())) { setError('Write the date as YYYY-MM-DD'); return; }
        Alert.alert('Post to all staff?', 'Every active staff member gets a notification.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Post', onPress: async () => {
          setBusy(true);
          try { await postNotice(supabase(), title.trim(), body.trim(), until.trim() || null); setTitle(''); setBody(''); setUntil(''); setOk('Posted. Staff were told.'); await load(); }
          catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
        } }]);
      }} />
      {rows.map((n) => (
        <Card key={n.id}>
          <T style={{ fontWeight: '700', fontSize: 17 }}>{n.title}</T>
          <T style={{ color: colors.textSecondary }}>{`${formatDate(n.created_at.slice(0, 10))}${n.until_date ? `, until ${formatDate(n.until_date)}` : ''}`}</T>
          <T style={{ marginVertical: 6 }}>{n.body}</T>
          <Button label="Remove" kind="quiet" onPress={() => Alert.alert('Remove this notice?', 'Staff will no longer see it.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: async () => {
            try { await removeNotice(supabase(), n.id); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
          } }])} />
        </Card>
      ))}
      <Button label="Back" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
