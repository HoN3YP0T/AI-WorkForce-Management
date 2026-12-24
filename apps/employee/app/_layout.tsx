import { Sora_600SemiBold, Sora_700Bold } from '@expo-google-fonts/sora';
import { HankenGrotesk_400Regular, HankenGrotesk_600SemiBold } from '@expo-google-fonts/hanken-grotesk';
import { AuthProvider, Loading, UpdatePrompt, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

function Routes() {
  const { ready, session, profile, locked } = useAuth();
  if (!ready) return <Loading />;
  const signedIn = !!session;
  const isEmployee = profile?.role === 'employee' && profile.active;
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && locked}>
        <Stack.Screen name="unlock" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && !locked && !isEmployee}>
        <Stack.Screen name="not-for-you" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && !locked && isEmployee}>
        <Stack.Screen name="(app)" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    Sora: Sora_700Bold,
    Sora_600: Sora_600SemiBold,
    HankenGrotesk: HankenGrotesk_400Regular,
    HankenGrotesk_600: HankenGrotesk_600SemiBold,
  });
  if (!fontsLoaded) return null;
  return (
    <AuthProvider>
      <StatusBar style="dark" />
      <Routes />
      <UpdatePrompt apk="MyWorkforce" />
    </AuthProvider>
  );
}
