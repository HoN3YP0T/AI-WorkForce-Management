import { friendlyError } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Button, Input, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { emailSchema } from '@workforce/validation';
import { router } from 'expo-router';
import { useState } from 'react';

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
    if (error) setError(error.message.includes('Invalid login') ? 'Email or password is wrong.' : friendlyError(error.message));
  }

  return (
    <Screen>
      <Title sub={t.appAdmin}>{t.logIn}</Title>
      <Input label={t.email} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
      <Input label={t.password} value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" />
      <Message error={error} />
      <Button label={t.logIn} onPress={logIn} busy={busy} />
      <Button label={t.forgotPassword} kind="plain" onPress={() => router.push('/forgot')} />
      <T style={{ marginTop: 24, color: '#4A5B56' }}>New to the office team? Create your account on the Workforce Ops website first, using the email the owner invited.</T>
    </Screen>
  );
}
