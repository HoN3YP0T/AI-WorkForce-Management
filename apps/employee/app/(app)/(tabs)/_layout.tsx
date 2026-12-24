import { strings } from '@workforce/i18n';
import { tabOptions } from '@workforce/mobile';
import { Tabs } from 'expo-router/js-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const t = strings('en');

export default function EmployeeTabs() {
  const insets = useSafeAreaInsets();
  return (
    <Tabs screenOptions={tabOptions(insets.bottom, {
      index: 'home-outline', duties: 'calendar-outline', pay: 'wallet-outline', leave: 'airplane-outline', me: 'person-circle-outline',
    })}>
      <Tabs.Screen name="index" options={{ title: t.today }} />
      <Tabs.Screen name="duties" options={{ title: t.week }} />
      <Tabs.Screen name="pay" options={{ title: t.pay }} />
      {/* Leave opens from Me now, so the bar keeps four tabs. */}
      <Tabs.Screen name="leave" options={{ title: t.leave, href: null }} />
      <Tabs.Screen name="me" options={{ title: t.me }} />
    </Tabs>
  );
}
