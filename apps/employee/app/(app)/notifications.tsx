import { listNotifications, markNotificationsRead, type Notification } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Card, Loading, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { dubaiDate, dubaiTime, formatDate } from '@workforce/validation';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable } from 'react-native';

const t = strings('en');

/** Alerts: duty changes, the roster being ready, documents to renew. */
export default function Notifications() {
  const [rows, setRows] = useState<Notification[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    listNotifications(supabase(), 40).then(async (r) => {
      setRows(r);
      await markNotificationsRead(supabase(), r.filter((x) => !x.read_at).map((x) => x.id));
    }).catch((e) => setError(e.message));
  }, []);
  if (!rows && !error) return <Loading />;
  return (
    <Screen>
      <Title>{t.notifications}</Title>
      <Message error={error} />
      {rows?.map((n) => {
        const dutyId = typeof n.payload.duty_id === 'string' ? n.payload.duty_id : null;
        const target = n.kind === 'are_you_coming' || n.kind === 'cover_offer' ? '/' as const : n.kind === 'document_update' || n.kind === 'document_expiry' ? '/documents' as const : dutyId ? `/duty/${dutyId}` as const : n.kind === 'extra_shifts' ? '/extra-shifts' as const : n.kind === 'duty_reminder' ? '/duties' as const : null;
        return (
          <Pressable key={n.id} disabled={!target} onPress={() => target && router.push(target)}>
            <Card style={!n.read_at ? { borderWidth: 2, borderColor: colors.main } : undefined}>
              <T style={{ fontWeight: '700', fontSize: 18 }}>{(!n.read_at ? '● ' : '') + n.title}</T>
              <T style={{ marginTop: 4 }}>{n.body}</T>
              <T style={{ color: colors.textSecondary, marginTop: 6, fontSize: 14 }}>{`${formatDate(dubaiDate(n.created_at))}, ${dubaiTime(n.created_at)}`}</T>
            </Card>
          </Pressable>
        );
      })}
      {rows?.length === 0 && <T style={{ color: colors.textSecondary }}>{t.noNews}</T>}
    </Screen>
  );
}
