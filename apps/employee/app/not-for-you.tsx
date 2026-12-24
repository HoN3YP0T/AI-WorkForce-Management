import { strings } from '@workforce/i18n';
import { Button, Screen, T, Title, useAuth } from '@workforce/mobile';

const t = strings('en');

export default function NotForYou() {
  const { profile, signOut } = useAuth();
  return (
    <Screen>
      <Title sub={t.appEmployee}>Wrong app</Title>
      <T>{profile && !profile.active ? 'Your login is switched off. Please contact the office.' : t.employeeOnly}</T>
      <Button label={t.logOut} kind="quiet" onPress={signOut} />
    </Screen>
  );
}
