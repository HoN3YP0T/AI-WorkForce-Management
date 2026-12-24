import { documentLink, listDocuments, myPapersSent, type MyPaper, type StaffDocument } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Loading, Message, Pill, Screen, SmallButton, T, Title, fontSemi, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { DOC_LABELS, daysBetween, dubaiToday, formatDate, type DocType } from '@workforce/validation';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, RefreshControl, ScrollView, View } from 'react-native';

const t = strings('en');
const SOON = 60;

/** My visa, IDs and cards, with their dates. A renewed one is sent from here as a photo. */
export default function MyDocuments() {
  const { profile } = useAuth();
  const [docs, setDocs] = useState<StaffDocument[] | null>(null);
  const [sent, setSent] = useState<MyPaper[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!profile?.employee_id) return;
    try {
      const db = supabase();
      const [d, p] = await Promise.all([listDocuments(db, profile.employee_id), myPapersSent(db)]);
      setDocs([...d].sort((a, b) => a.expires_on.localeCompare(b.expires_on)));
      setSent(p);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [profile?.employee_id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (!docs && !error) return <Loading />;
  const today = dubaiToday();
  const open = (type?: DocType) => router.push({ pathname: '/new-paper', params: type ? { type } : {} });
  // The newest one sent for each kind says whether it is being checked or must be sent again.
  const last = (type: DocType) => sent.find((x) => x.doc_type === type);
  const known = new Set(docs?.map((d) => d.doc_type));
  const extra = [...new Map(sent.filter((x) => !known.has(x.doc_type) && (x.status === 'pending' || x.status === 'declined')).reverse().map((x) => [x.doc_type, x])).values()];

  return (
    <ScrollView style={{ backgroundColor: colors.background }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <Screen scroll={false}>
        <Title sub={t.papersNote}>{t.myDocuments}</Title>
        <Message error={error} />
        {docs?.map((d) => {
          const left = daysBetween(today, d.expires_on);
          const p = last(d.doc_type);
          return (
            <View key={d.id} style={{ backgroundColor: colors.card, borderRadius: 24, borderWidth: 1, borderColor: colors.line, padding: 16, marginBottom: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <T style={{ fontFamily: fontSemi, fontSize: 18 }}>{DOC_LABELS[d.doc_type]}</T>
                  <T style={{ color: colors.textSecondary, fontSize: 14.5, marginTop: 1 }}>{`${t.expires} ${formatDate(d.expires_on)}`}</T>
                </View>
                <Pill tone={left <= 7 ? 'warn' : left <= SOON ? 'sun' : 'green'} text={left < 0 ? t.expired : t.daysLeft(left)} />
              </View>
              <State p={p} />
              {(p?.status !== 'pending' || d.file_path) && (
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
                  {d.file_path ? <View style={{ flex: 1 }}><SmallButton kind="quiet" icon="image-outline" label={t.seePhoto} onPress={async () => { try { await Linking.openURL(await documentLink(supabase(), d.file_path!)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } }} /></View> : null}
                  {p?.status !== 'pending' && <View style={{ flex: 1.3 }}><SmallButton kind={left <= SOON || p?.status === 'declined' ? 'main' : 'tint'} icon="camera" label={t.sendNewOne} onPress={() => open(d.doc_type)} /></View>}
                </View>
              )}
            </View>
          );
        })}
        {extra.map((p) => (
          <View key={p.id} style={{ backgroundColor: colors.card, borderRadius: 24, borderWidth: 1, borderColor: colors.line, padding: 16, marginBottom: 12 }}>
            <T style={{ fontFamily: fontSemi, fontSize: 18 }}>{DOC_LABELS[p.doc_type]}</T>
            <State p={p} />
            {p.status === 'declined' && <View style={{ marginTop: 14 }}><SmallButton icon="camera" label={t.sendNewOne} onPress={() => open(p.doc_type)} /></View>}
          </View>
        ))}
        {docs?.length === 0 && extra.length === 0 && <T style={{ color: colors.textSecondary, marginBottom: 14 }}>{t.noPapers}</T>}
        <SmallButton kind="quiet" icon="add" label={t.sendAnother} onPress={() => open()} />
      </Screen>
    </ScrollView>
  );
}

function State({ p }: { p?: MyPaper }) {
  if (p?.status === 'pending') return <View style={{ marginTop: 12 }}><Pill tone="blue" icon="time-outline" text={t.sentChecking} /></View>;
  if (p?.status !== 'declined') return null;
  return (
    <View style={{ backgroundColor: colors.warningSoft, borderRadius: 16, padding: 12, marginTop: 12 }}>
      <T style={{ fontFamily: fontSemi, fontSize: 15, color: colors.warning }}>{t.sendAgain}</T>
      {p.note ? <T style={{ fontSize: 15, marginTop: 1 }}>{p.note}</T> : null}
    </View>
  );
}
