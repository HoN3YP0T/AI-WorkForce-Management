import { PushAlerts } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import Constants from 'expo-constants';
import { Stack } from 'expo-router';

// Tabs (Today, Roster, People) plus screens opened from them. The Requests tab comes in Phase 3.
export default function AppLayout() {
  return (
    <>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} />
      <PushAlerts forApp="admin" ready={!!Constants.expoConfig?.extra?.push} />
    </>
  );
}
