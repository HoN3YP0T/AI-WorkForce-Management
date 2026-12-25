import { listNotifications, markNotificationsRead, type Notification } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Card, Loading, Message, Screen, T, Title, clearPhoneAlerts, supabase, useOnAlert } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { alertScreen, dubaiDate, dubaiTime, formatDate } from '@workforce/validation';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable } from 'react-native';

const t = strings('en');

/** Alerts: duty changes, the roster being ready, documents to renew. */
export default function Notifications() {
  const [rows, setRows] = useState<Notification[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    listNotifications(supabase(), 40).then(async (r) => {
      setRows(r);
      await markNotificationsRead(supabase(), r.filter((x) => !x.read_at).map((x) => x.id));
      await clearPhoneAlerts();
    }).catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  useOnAlert(load);
  if (!rows && !error) return <Loading />;
  return (
    <Screen>
      <Title>{t.notifications}</Title>
      <Message error={error} />
      {rows?.map((n) => {
        const target = alertScreen('employee', n);
        return (
          <Pressable key={n.id} disabled={!target} onPress={() => target && router.push({ pathname: target.pathname as '/', params: target.params })}>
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
