import { requestsCount } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { supabase, tabOptions, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { Tabs } from 'expo-router/js-tabs';
import { useEffect, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const t = strings('en');

export default function AdminTabs() {
  const { profile } = useAuth();
  const insets = useSafeAreaInsets();
  // Supervisors see their own hotel's day only; they cannot open staff records.
  const office = profile?.role !== 'supervisor', plans = profile?.role === 'owner' || profile?.role === 'operations';
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    if (!office) return;
    const load = () => requestsCount(supabase()).then((c) => setWaiting(c.total)).catch(() => {});
    load();
    const h = setInterval(load, 60_000);
    return () => clearInterval(h);
  }, [office]);
  return (
    <Tabs screenOptions={tabOptions(insets.bottom, {
      index: 'today-outline', send: 'paper-plane-outline', roster: 'grid-outline', requests: 'checkmark-done-outline', people: 'people-outline', more: 'menu-outline',
    })}>
      <Tabs.Screen name="index" options={{ title: t.today }} />
      {/* Sending staff is the everyday job. The roster is then under More; the others keep it here. */}
      <Tabs.Screen name="send" options={{ title: 'Send staff', href: plans ? undefined : null }} />
      <Tabs.Screen name="roster" options={{ title: 'Roster', href: plans ? null : undefined }} />
      <Tabs.Screen name="requests" options={{ title: 'Requests', href: office ? undefined : null, tabBarBadge: waiting || undefined,
        tabBarBadgeStyle: { backgroundColor: colors.warning, color: '#FFFFFF', fontSize: 11 } }} />
      <Tabs.Screen name="people" options={{ title: t.people, href: office ? undefined : null }} />
      {/* Clients opens from More now, so the bar keeps five tabs. */}
      <Tabs.Screen name="hotels" options={{ title: 'Clients', href: null }} />
      <Tabs.Screen name="more" options={{ title: 'More' }} />
    </Tabs>
  );
}
