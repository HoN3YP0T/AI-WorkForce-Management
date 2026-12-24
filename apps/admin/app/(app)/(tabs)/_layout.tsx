import { strings } from '@workforce/i18n';
import { tabOptions, useAuth } from '@workforce/mobile';
import { Tabs } from 'expo-router/js-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const t = strings('en');

export default function AdminTabs() {
  const { profile } = useAuth();
  const insets = useSafeAreaInsets();
  // Supervisors see their own hotel's day only; they cannot open staff records.
  const office = profile?.role !== 'supervisor';
  return (
    <Tabs screenOptions={tabOptions(insets.bottom, {
      index: 'today-outline', roster: 'grid-outline', requests: 'checkmark-done-outline', hotels: 'business-outline', people: 'people-outline', more: 'menu-outline',
    })}>
      <Tabs.Screen name="index" options={{ title: t.today }} />
      <Tabs.Screen name="roster" options={{ title: 'Roster' }} />
      <Tabs.Screen name="requests" options={{ title: 'Requests', href: office ? undefined : null }} />
      <Tabs.Screen name="hotels" options={{ title: 'Clients', href: office ? undefined : null }} />
      <Tabs.Screen name="people" options={{ title: t.people, href: office ? undefined : null }} />
      <Tabs.Screen name="more" options={{ title: 'More' }} />
    </Tabs>
  );
}
