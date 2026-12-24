import { strings } from '@workforce/i18n';
import { Button, Message, Screen, Title, useAuth } from '@workforce/mobile';
import { useEffect, useState } from 'react';

const t = strings('en');

export default function UnlockScreen() {
  const { unlock, signOut } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const tryUnlock = async () => {
    setError(null);
    if (!(await unlock('Unlock Workforce Ops'))) setError('Not unlocked. Try again, or log out and log in with your password.');
  };
  useEffect(() => { tryUnlock(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Screen>
      <Title sub={t.appAdmin}>{t.unlock}</Title>
      <Message error={error} />
      <Button label={t.useFingerprint} onPress={tryUnlock} />
      <Button label={t.logOut} kind="quiet" onPress={signOut} />
    </Screen>
  );
}
