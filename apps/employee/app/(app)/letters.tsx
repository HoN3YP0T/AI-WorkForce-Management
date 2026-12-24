import { LETTER_LABELS, askLetter, documentLink, myLetters, type LetterKind, type LetterRequest } from '@workforce/api';
import { Button, Card, Input, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { formatDate } from '@workforce/validation';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, View } from 'react-native';

const KINDS: LetterKind[] = ['salary_certificate', 'noc', 'experience', 'other'];
const STATUS = { requested: 'Asked, waiting', ready: 'Ready', declined: 'Declined' } as const;

/** Ask the office for a letter and get it in the app. */
export default function Letters() {
  const [rows, setRows] = useState<LetterRequest[]>([]);
  const [kind, setKind] = useState<LetterKind>('salary_certificate');
  const [purpose, setPurpose] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => myLetters(supabase()).then(setRows).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  return (
    <Screen>
      <Title sub="Salary certificate, NOC, experience letter">Letters</Title>
      <Card>
        <T style={{ fontWeight: '700', fontSize: 18, marginBottom: 8 }}>Ask for a letter</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
          {KINDS.map((k) => (
            <Pressable key={k} accessibilityRole="button" accessibilityState={{ selected: kind === k }} onPress={() => setKind(k)}
              style={{ minHeight: 44, paddingHorizontal: 14, borderRadius: 14, justifyContent: 'center', backgroundColor: kind === k ? colors.main : colors.quiet }}>
              <T style={{ fontWeight: '600', color: kind === k ? '#FFFFFF' : colors.text }}>{LETTER_LABELS[k]}</T>
            </Pressable>
          ))}
        </View>
        <Input label="What is it for?" value={purpose} onChangeText={setPurpose} placeholder="For a bank account, a visa, a new job…" />
        <Message error={error} ok={ok} />
        <Button label="Ask the office" busy={busy} onPress={async () => {
          setError(null); setOk(null);
          if (purpose.trim().length < 2) { setError('Write what the letter is for'); return; }
          setBusy(true);
          try { await askLetter(supabase(), kind, purpose.trim()); setPurpose(''); setOk('Sent. You will get a notification when it is ready.'); await load(); }
          catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
        }} />
      </Card>
      {rows.map((r) => (
        <Card key={r.id}>
          <View style={{ flexDirection: 'row' }}>
            <T style={{ flex: 1, fontWeight: '700', fontSize: 17 }}>{LETTER_LABELS[r.kind]}</T>
            <T style={{ fontWeight: '600', color: r.status === 'ready' ? colors.main : r.status === 'declined' ? colors.warning : colors.textSecondary }}>{STATUS[r.status]}</T>
          </View>
          <T style={{ color: colors.textSecondary }}>{`${r.purpose} · asked ${formatDate(r.created_at.slice(0, 10))}`}</T>
          {r.office_note ? <T style={{ marginTop: 4 }}>{r.office_note}</T> : null}
          {r.file_path ? <Button label="Open the letter" kind="plain" onPress={async () => {
            try { await Linking.openURL(await documentLink(supabase(), r.file_path!)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
          }} /> : null}
        </Card>
      ))}
      <Button label="Back" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
