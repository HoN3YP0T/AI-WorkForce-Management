import { LETTER_LABELS, answerLetter, documentLink, listLetters, uploadLetterFile, type LetterRequest } from '@workforce/api';
import { Button, Card, Input, Message, Screen, T, Title, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { formatDate } from '@workforce/validation';
import * as DocumentPicker from 'expo-document-picker';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, View } from 'react-native';

/** Letter requests from staff: attach the letter (PDF or photo) and mark it ready, or decline with a reason. */
export default function Letters() {
  const { profile } = useAuth();
  const [rows, setRows] = useState<LetterRequest[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [file, setFile] = useState<{ uri: string; name: string; type: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => listLetters(supabase()).then(setRows).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  if (!profile || !['owner', 'hr'].includes(profile.role)) return <Screen><Message error="Only the owner and HR can answer letter requests." /></Screen>;
  const waiting = rows.filter((r) => r.status === 'requested');
  const done = rows.filter((r) => r.status !== 'requested').slice(0, 20);

  const answer = async (r: LetterRequest, status: 'ready' | 'declined') => {
    setError(null); setBusy(true);
    try {
      const db = supabase();
      let path: string | undefined;
      if (status === 'ready' && file) {
        const bytes = await (await fetch(file.uri)).arrayBuffer();
        path = await uploadLetterFile(db, r.employee_id, file.name, bytes, file.type);
      }
      await answerLetter(db, r.id, status, note.trim() || undefined, path);
      setOpen(null); setNote(''); setFile(null); await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };

  return (
    <Screen>
      <Title sub={`${waiting.length} waiting`}>Letter requests</Title>
      <Message error={error} />
      {waiting.map((r) => (
        <Card key={r.id}>
          <T style={{ fontWeight: '700', fontSize: 17 }}>{`${LETTER_LABELS[r.kind]} for ${r.employees?.full_name ?? ''}`}</T>
          <T style={{ color: colors.textSecondary }}>{`${r.purpose} · asked ${formatDate(r.created_at.slice(0, 10))}`}</T>
          {open === r.id ? (
            <View style={{ marginTop: 12 }}>
              <Input label="Note to the person (needed to decline)" value={note} onChangeText={setNote} placeholder="Collect the signed copy on Thursday" />
              <Button label={file ? `File: ${file.name}` : 'Attach the letter (PDF or photo)'} kind="plain" onPress={async () => {
                const res = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: true });
                const a = res.canceled ? null : res.assets[0];
                if (a) setFile({ uri: a.uri, name: a.name, type: a.mimeType ?? 'application/pdf' });
              }} />
              <Button label="Mark ready" busy={busy} onPress={() => answer(r, 'ready')} />
              <Button label="Decline" kind="quiet" onPress={() => answer(r, 'declined')} />
            </View>
          ) : <Button label="Answer" kind="plain" onPress={() => { setOpen(r.id); setNote(''); setFile(null); }} />}
        </Card>
      ))}
      {waiting.length === 0 && <T style={{ color: colors.textSecondary, marginBottom: 12 }}>No letters waiting.</T>}
      {done.length > 0 && (
        <Card>
          <T style={{ fontWeight: '700', marginBottom: 4 }}>Answered</T>
          {done.map((r) => (
            <View key={r.id} style={{ paddingVertical: 6 }}>
              <T>{`${r.employees?.full_name ?? ''}, ${LETTER_LABELS[r.kind]}: ${r.status === 'ready' ? 'ready' : 'declined'}`}</T>
              {r.file_path ? <Button label="Open file" kind="quiet" onPress={async () => Linking.openURL(await documentLink(supabase(), r.file_path!))} /> : null}
            </View>
          ))}
        </Card>
      )}
      <Button label="Back" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
