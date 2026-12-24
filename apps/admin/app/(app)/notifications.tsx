import { listNotifications, markNotificationsRead, type Notification } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Card, Loading, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { dubaiDate, dubaiTime, formatDate } from '@workforce/validation';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable } from 'react-native';

const t = strings('en');

/** Alerts: staff not arrived, empty posts, documents to renew. */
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
        const target = n.kind === 'no_show' || n.kind === 'duty_report' ? '/'  : n.kind === 'empty_post' ? '/roster' : n.kind === 'document_expiry' ? '/expiring' : n.kind === 'document_update' ? '/papers'
          : n.kind === 'cover_found' ? '/' : n.kind === 'next_week' ? { pathname: '/roster' as const, params: { date: String(n.payload?.week_start ?? '') } } : null;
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
