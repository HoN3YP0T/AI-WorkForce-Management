import { colors } from '@workforce/tokens';
import { Stack } from 'expo-router';

// Tabs (Home, Duties, Pay, Leave, Me) plus screens opened from them.
export default function AppLayout() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} />;
}
