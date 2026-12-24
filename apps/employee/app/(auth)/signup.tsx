import { friendlyError } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Button, Input, Message, Screen, Title, supabase } from '@workforce/mobile';
import { emailSchema } from '@workforce/validation';
import { router } from 'expo-router';
import { useState } from 'react';

const t = strings('en');
// Where the confirmation link goes: the Workforce Ops website shows "email confirmed".
const SITE = process.env.EXPO_PUBLIC_SITE_URL;

export default function SignupScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create() {
    setError(null);
    const e = emailSchema.safeParse(email);
    if (!e.success) return setError('Enter a valid email');
    if (password.length < 8) return setError(t.passwordRule);
    if (password !== again) return setError('The two passwords are not the same');
    setBusy(true);
    const { error } = await supabase().auth.signUp({ email: e.data, password, options: SITE ? { emailRedirectTo: `${SITE}/login?confirmed=1` } : undefined });
    setBusy(false);
    if (error) return setError(friendlyError(error.message));
    setOk(t.checkEmail);
  }

  return (
    <Screen>
      <Title sub={t.appEmployee}>{t.createAccount}</Title>
      <Input label={t.email} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
      <Input label={`${t.password} (${t.passwordRule.toLowerCase()})`} value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" />
      <Input label="Password again" value={again} onChangeText={setAgain} secureTextEntry autoComplete="new-password" />
      <Message error={error} ok={ok} />
      {ok ? <Button label={t.logIn} onPress={() => router.back()} /> : <Button label={t.createAccount} onPress={create} busy={busy} />}
      <Button label={t.haveAccount} kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
