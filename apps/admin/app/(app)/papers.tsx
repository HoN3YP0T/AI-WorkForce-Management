import { decidePaper, documentLink, papersWaiting, type PaperWaiting } from '@workforce/api';
import { Avatar, DatePick, Input, Loading, Message, Screen, SmallButton, T, Title, fontSemi, supabase } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { DOC_LABELS, daysBetween, dubaiToday, formatDate } from '@workforce/validation';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Image, Modal, Pressable, View } from 'react-native';

const PAGE = 10;

/** New visas, IDs and cards sent by staff as photos. Check the date on the photo and confirm. */
export default function Papers() {
  const [list, setList] = useState<PaperWaiting[] | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [big, setBig] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const load = useCallback(() => papersWaiting(supabase()).then(setList).catch((e) => setError(e.message)), []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  if (!list && !error) return <Loading />;
  return (
    <>
      <Screen>
        <Title sub="Sent by staff from their phone">New papers</Title>
        <Message error={error} ok={ok} />
        {list?.length === 0 && <T style={{ color: colors.textSecondary }}>Nothing to confirm. When a paper is about to run out, the person is asked to send a photo of the new one.</T>}
        {list?.slice(0, shown).map((x) => (
          <Paper key={x.id} x={x} onOpen={setBig} onError={setError} onDone={async (text) => { setError(null); setOk(text); await load(); }} />
        ))}
        {(list?.length ?? 0) > shown && <SmallButton kind="quiet" label={`Show more, ${list!.length - shown} left`} onPress={() => setShown(shown + PAGE)} />}
      </Screen>
      <Modal visible={!!big} transparent animationType="fade" onRequestClose={() => setBig(null)} statusBarTranslucent>
        <Pressable accessibilityRole="button" accessibilityLabel="Close the photo" onPress={() => setBig(null)} style={{ flex: 1, backgroundColor: 'rgba(11,21,80,0.94)', justifyContent: 'center' }}>
          {big ? <Image source={{ uri: big }} resizeMode="contain" style={{ width: '100%', height: '80%' }} /> : null}
          <T style={{ color: '#FFFFFF', textAlign: 'center', fontFamily: fontSemi }}>Tap to close</T>
        </Pressable>
      </Modal>
    </>
  );
}

function Paper({ x, onOpen, onDone, onError }: { x: PaperWaiting; onOpen: (uri: string) => void; onDone: (text: string) => Promise<void>; onError: (m: string) => void }) {
  const [photo, setPhoto] = useState<string | null>(null);
  const [expires, setExpires] = useState<string | null>(x.expires_on);
  const [mode, setMode] = useState<'date' | 'back' | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null);
  useEffect(() => { documentLink(supabase(), x.file_path).then(setPhoto).catch(() => {}); }, [x.file_path]);
  const what = DOC_LABELS[x.doc_type];
  const left = x.old_expires_on ? daysBetween(dubaiToday(), x.old_expires_on) : null;
  const answer = async (yes: boolean) => {
    if (!expires) return;
    setBusy(yes ? 'yes' : 'no');
    try {
      await decidePaper(supabase(), x.id, yes, { expires, note });
      await onDone(yes ? `${x.full_name}: ${what} saved, runs out on ${formatDate(expires)}.` : `${x.full_name} was asked to send it again.`);
    } catch (e) { onError(e instanceof Error ? e.message : String(e)); setBusy(null); }
  };
  return (
    <View style={{ backgroundColor: colors.card, borderRadius: 24, borderWidth: 1, borderColor: colors.line, padding: 16, marginBottom: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Avatar name={x.full_name} />
        <View style={{ flex: 1 }}>
          <T style={{ fontFamily: fontSemi, fontSize: 17 }}>{x.full_name}</T>
          <T style={{ color: colors.textSecondary, fontSize: 14.5 }}>{`${what}${x.number ? `, ${x.number}` : ''}`}</T>
        </View>
      </View>
      <Pressable accessibilityRole="imagebutton" accessibilityLabel={`Photo of the ${what} of ${x.full_name}. Open it large`} disabled={!photo} onPress={() => photo && onOpen(photo)}
        style={{ height: 190, borderRadius: 18, overflow: 'hidden', backgroundColor: colors.quiet, marginTop: 12, alignItems: 'center', justifyContent: 'center' }}>
        {photo ? <Image source={{ uri: photo }} resizeMode="cover" style={{ width: '100%', height: '100%' }} /> : <Ionicons name="image-outline" size={30} color={colors.textSecondary} />}
      </Pressable>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 }}>
        <View style={{ flex: 1 }}>
          <T style={{ fontFamily: fontSemi, fontSize: 16 }}>{expires ? `New date: ${formatDate(expires)}` : 'Choose the date on the photo'}</T>
          <T style={{ fontSize: 14, color: left != null && left < 0 ? colors.warning : colors.textSecondary }}>
            {left == null ? 'No old one saved' : left < 0 ? `The old one ran out on ${formatDate(x.old_expires_on!)}` : left === 0 ? 'The old one runs out today' : `The old one runs out in ${left} ${left === 1 ? 'day' : 'days'}`}</T>
        </View>
        <SmallButton kind="quiet" label={mode === 'date' ? 'Done' : 'Change'} disabled={!expires} onPress={() => setMode(mode === 'date' ? null : 'date')} />
      </View>
      {mode === 'date' && <View style={{ marginTop: 10 }}><DatePick value={x.expires_on} onChange={setExpires} /></View>}
      {mode === 'back' ? (
        <View style={{ marginTop: 10 }}>
          <Input label="What is wrong?" value={note} onChangeText={setNote} maxLength={300} placeholder="The photo is not clear" />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}><SmallButton kind="quiet" label="Cancel" onPress={() => setMode(null)} /></View>
            <View style={{ flex: 1.4 }}><SmallButton label="Ask for a new photo" busy={busy === 'no'} disabled={note.trim().length < 3} onPress={() => answer(false)} /></View>
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
          <View style={{ flex: 1 }}><SmallButton kind="quiet" label="Not right" disabled={!!busy} onPress={() => setMode('back')} /></View>
          <View style={{ flex: 1.4 }}><SmallButton icon="checkmark" label="Confirm" busy={busy === 'yes'} disabled={!!busy || !expires} onPress={() => answer(true)} /></View>
        </View>
      )}
    </View>
  );
}
