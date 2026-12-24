import { sendPaper } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Button, DatePick, Input, Message, Screen, SectionLabel, Segments, T, Title, fontHead, fontSemi, supabase, useAuth } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { DOC_LABELS, dubaiToday, formatDate, type DocType } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Image, Pressable, View } from 'react-native';
import { PhotoTaker } from '../../lib/photo';

const t = strings('en');
const TYPES = Object.keys(DOC_LABELS) as DocType[];

/** Send a renewed visa, ID or card: a photo and the new date. The office only confirms it. */
export default function NewPaper() {
  const { type: asked } = useLocalSearchParams<{ type?: string }>();
  const { profile } = useAuth();
  const [type, setType] = useState<DocType>(TYPES.includes(asked as DocType) ? asked as DocType : 'emirates_id');
  const [photo, setPhoto] = useState<{ uri: string; bytes: ArrayBuffer } | null>(null);
  const [camera, setCamera] = useState(false);
  const [expires, setExpires] = useState<string | null>(null);
  const [number, setNumber] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (camera) {
    return (
      <Screen>
        <Title sub={t.paperPhotoNote}>{DOC_LABELS[type]}</Title>
        <PhotoTaker onCancel={() => setCamera(false)} onDone={(p) => { setPhoto(p); setCamera(false); }} />
      </Screen>
    );
  }
  if (sent) {
    return (
      <Screen>
        <Title>{DOC_LABELS[type]}</Title>
        <View style={{ alignItems: 'center', gap: 14, paddingVertical: 40 }}>
          <View style={{ width: 84, height: 84, borderRadius: 30, backgroundColor: colors.goodSoft, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="checkmark" size={44} color={colors.good} /></View>
          <T style={{ fontFamily: fontHead, fontSize: 20, textAlign: 'center', maxWidth: 280 }}>{t.paperSent}</T>
          <T style={{ color: colors.textSecondary }}>{t.runsOutOn(formatDate(expires!))}</T>
        </View>
        <Button label={t.myDocuments} onPress={() => router.replace('/documents')} />
      </Screen>
    );
  }
  const old = expires !== null && expires <= dubaiToday();
  const send = async () => {
    if (!photo || !expires || !profile?.employee_id) return;
    setBusy(true); setError(null);
    try { await sendPaper(supabase(), profile.employee_id, { type, expires, number, file: photo.bytes, contentType: 'image/jpeg' }); setSent(true); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };
  return (
    <Screen>
      <Title sub={asked ? DOC_LABELS[type] : undefined}>{t.newPaper}</Title>
      {!asked && (
        <>
          <SectionLabel style={{ marginTop: 0 }}>{t.whichPaper}</SectionLabel>
          <Segments value={type} onChange={setType} options={TYPES.map((x) => ({ value: x, label: DOC_LABELS[x] }))} />
          <View style={{ height: 18 }} />
        </>
      )}
      <Pressable accessibilityRole="button" accessibilityLabel={photo ? t.takeAgain : t.paperPhoto} onPress={() => setCamera(true)}
        style={{ minHeight: 170, borderRadius: 24, overflow: 'hidden', borderWidth: photo ? 0 : 2, borderStyle: 'dashed', borderColor: colors.main, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' }}>
        {photo ? (
          <>
            <Image source={{ uri: photo.uri }} resizeMode="cover" style={{ width: '100%', height: 210 }} />
            <View style={{ position: 'absolute', bottom: 12, right: 12, backgroundColor: '#FFFFFF', borderRadius: 14, paddingHorizontal: 14, minHeight: 40, justifyContent: 'center' }}><T style={{ fontFamily: fontSemi, color: colors.main, fontSize: 15 }}>{t.takeAgain}</T></View>
          </>
        ) : (
          <View style={{ alignItems: 'center', gap: 8, padding: 18 }}>
            <Ionicons name="camera" size={34} color={colors.main} />
            <T style={{ fontFamily: fontHead, fontSize: 18, color: colors.main }}>{t.paperPhoto}</T>
            <T style={{ fontSize: 14.5, textAlign: 'center' }}>{t.paperPhotoNote}</T>
          </View>
        )}
      </Pressable>
      <SectionLabel style={{ marginTop: 22 }}>{expires ? t.runsOutOn(formatDate(expires)) : t.whenRunsOut}</SectionLabel>
      <DatePick value={null} onChange={setExpires} />
      <View style={{ height: 16 }} />
      <Input label={t.paperNumber} value={number} onChangeText={setNumber} maxLength={60} autoCapitalize="characters" />
      <Message error={old ? 'This date has passed. Choose the new date on the paper.' : error} />
      <Button label={t.sendToOffice} busy={busy} disabled={!photo || !expires || old} onPress={send} />
    </Screen>
  );
}
