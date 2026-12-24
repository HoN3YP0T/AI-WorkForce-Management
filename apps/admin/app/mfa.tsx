import { strings } from '@workforce/i18n';
import { Button, Input, Message, Screen, T, Title, supabase, useAuth } from '@workforce/mobile';
import { useEffect, useState } from 'react';

const t = strings('en');

/** Owner, HR and Accountant type the code from their authenticator app. Set-up is done on the website. */
export default function MfaScreen() {
  const { signOut, refreshProfile } = useAuth();
  const [factorId, setFactorId] = useState<string | null | undefined>(undefined);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase().auth.mfa.listFactors().then(({ data }) => setFactorId(data?.totp.find((f) => f.status === 'verified')?.id ?? null));
  }, []);

  async function verify() {
    if (!factorId) return;
    const { error } = await supabase().auth.mfa.challengeAndVerify({ factorId, code: code.replace(/\s/g, '') });
    if (error) return setError('That code did not work. Try the newest code.');
    await supabase().auth.refreshSession();
    await refreshProfile();
  }

  return (
    <Screen>
      <Title sub={t.appAdmin}>Two-step login</Title>
      {factorId === null ? (
        <T>Your role needs a two-step code. Set it up once on the Workforce Ops website, then come back here.</T>
      ) : (
        <>
          <Input label={t.code} value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={7} autoComplete="one-time-code" />
          <Message error={error} />
          <Button label={t.verify} onPress={verify} disabled={!factorId} />
        </>
      )}
      <Button label={t.logOut} kind="quiet" onPress={signOut} />
    </Screen>
  );
}
