import { friendlyError } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Button, Input, Message, Screen, ShiftSky, T, fontHead, supabase } from '@workforce/mobile';
import { dubaiTime, emailSchema } from '@workforce/validation';
import { colors } from '@workforce/tokens';
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

const t = strings('en');

export default function LoginScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function logIn() {
    setError(null);
    const e = emailSchema.safeParse(email);
    if (!e.success) return setError('Enter a valid email');
    setBusy(true);
    const { error } = await supabase().auth.signInWithPassword({ email: e.data, password });
    setBusy(false);
    if (error) {
      setError(error.message.includes('Invalid login') ? 'Email or password is wrong.'
        : error.message.includes('Email not confirmed') ? 'Confirm your email first. Check your inbox.' : friendlyError(error.message));
    }
  }

  return (
    <Screen>
      <View style={{ marginHorizontal: -20, marginBottom: 22 }}>
        <ShiftSky hour={Number(dubaiTime(new Date()).slice(0, 2))} lights={0.5} scene={190}>
          <T style={{ fontFamily: fontHead, fontSize: 34, letterSpacing: -0.9, color: '#FFFFFF', marginTop: 20 }}>{t.appEmployee}</T>
          <T style={{ fontSize: 17, color: '#FFFFFF', marginTop: 2, marginBottom: 12 }}>{t.logIn}</T>
        </ShiftSky>
      </View>
      <Input label={t.email} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" textContentType="emailAddress" />
      <Input label={t.password} value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" />
      <Message error={error} />
      <Button label={t.logIn} onPress={logIn} busy={busy} />
      <Button label={t.noAccount} kind="quiet" onPress={() => router.push('/signup')} />
      <Button label={t.forgotPassword} kind="plain" onPress={() => router.push('/forgot')} />
      <T style={{ marginTop: 24, color: colors.textSecondary }}>Use the email that HR has on your staff record.</T>
    </Screen>
  );
}
