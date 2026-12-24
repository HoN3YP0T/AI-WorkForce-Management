import { strings } from '@workforce/i18n';
import { Button, Input, Message, Screen, Title, supabase } from '@workforce/mobile';
import { emailSchema } from '@workforce/validation';
import { router } from 'expo-router';
import { useState } from 'react';

const t = strings('en');
const SITE = process.env.EXPO_PUBLIC_SITE_URL;

export default function ForgotScreen() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  async function send() {
    setError(null);
    const e = emailSchema.safeParse(email);
    if (!e.success) return setError('Enter a valid email');
    const { error } = await supabase().auth.resetPasswordForEmail(e.data, SITE ? { redirectTo: `${SITE}/auth/reset` } : undefined);
    if (error) return setError(error.message);
    setOk(t.resetSent);
  }

  return (
    <Screen>
      <Title sub={t.appEmployee}>{t.forgotPassword}</Title>
      <Input label={t.email} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" />
      <Message error={error} ok={ok} />
      <Button label={t.sendResetLink} onPress={send} />
      <Button label={t.logIn} kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
