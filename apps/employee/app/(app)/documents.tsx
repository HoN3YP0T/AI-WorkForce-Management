import { documentLink, listDocuments, type StaffDocument } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Button, Card, Loading, Message, Screen, T, Title, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { DOC_LABELS, daysBetween, dubaiToday, formatDate } from '@workforce/validation';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, RefreshControl, ScrollView, View } from 'react-native';

const t = strings('en');

export default function MyDocuments() {
  const { profile } = useAuth();
  const [docs, setDocs] = useState<StaffDocument[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!profile?.employee_id) return;
    try {
      setDocs(await listDocuments(supabase(), profile.employee_id));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [profile?.employee_id]);

  useEffect(() => { load(); }, [load]);

  if (!docs && !error) return <Loading />;
  const today = dubaiToday();

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
    >
      <Screen scroll={false}>
        <Title sub={`Hi ${profile?.full_name.split(' ')[0] ?? ''}`}>{t.myDocuments}</Title>
        <Message error={error} />
        {docs?.map((d) => {
          const left = daysBetween(today, d.expires_on);
          const soon = left <= 30;
          return (
            <Card key={d.id}>
              <T style={{ fontSize: 20, fontWeight: '600' }}>{DOC_LABELS[d.doc_type]}</T>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 }}>
                <T style={{ color: colors.textSecondary }}>{t.expires} {formatDate(d.expires_on)}</T>
                <T style={{ fontWeight: '600', color: soon ? colors.warning : colors.main }}>
                  {left < 0 ? `⚠ ${t.expired}` : soon ? `⚠ ${t.daysLeft(left)}` : `✓ ${t.daysLeft(left)}`}
                </T>
              </View>
              {soon && <T style={{ marginTop: 6, color: colors.warning }}>{t.renewSoon}. Please speak to HR.</T>}
              {d.file_path ? (
                <Button label="See scan" kind="quiet" onPress={async () => Linking.openURL(await documentLink(supabase(), d.file_path!))} />
              ) : null}
            </Card>
          );
        })}
        {docs?.length === 0 && <T style={{ color: colors.textSecondary }}>No documents yet. HR will add them.</T>}
        <Button label={t.back} kind="quiet" onPress={() => router.back()} />
      </Screen>
    </ScrollView>
  );
}
