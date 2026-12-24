import { Sora_600SemiBold, Sora_700Bold } from '@expo-google-fonts/sora';
import { HankenGrotesk_400Regular, HankenGrotesk_600SemiBold } from '@expo-google-fonts/hanken-grotesk';
import { AuthProvider, Loading, UpdatePrompt, useAuth, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { MFA_ROLES } from '@workforce/validation';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';

function Routes() {
  const { ready, session, profile, locked } = useAuth();
  const [aal2, setAal2] = useState<boolean | null>(null);

  useEffect(() => {
    if (!session) return setAal2(null);
    supabase().auth.mfa.getAuthenticatorAssuranceLevel().then(({ data }) => setAal2(data?.currentLevel === 'aal2'));
  }, [session]);

  if (!ready || (session && aal2 === null)) return <Loading />;
  const signedIn = !!session;
  const office = !!profile && profile.active && profile.role !== 'employee';
  const needsCode = office && MFA_ROLES.includes(profile!.role) && !aal2;
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && locked}>
        <Stack.Screen name="unlock" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && !locked && !office}>
        <Stack.Screen name="not-for-you" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && !locked && needsCode}>
        <Stack.Screen name="mfa" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && !locked && office && !needsCode}>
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
      <UpdatePrompt apk="WorkforceOps" />
    </AuthProvider>
  );
}
