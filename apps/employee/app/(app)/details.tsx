import { getEmployee, type Employee } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Button, Card, Loading, Row, Screen, T, Title, canUseBiometrics, biometricOn, setBiometricOn, supabase, useAuth } from '@workforce/mobile';
import { formatDate } from '@workforce/validation';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';

const t = strings('en');

export default function MyDetails() {
  const { profile } = useAuth();
  const [e, setE] = useState<Employee | null>(null);
  const [bioAvailable, setBioAvailable] = useState(false);
  const [bio, setBio] = useState(false);

  useEffect(() => {
    if (profile?.employee_id) getEmployee(supabase(), profile.employee_id).then(setE);
    canUseBiometrics().then(setBioAvailable);
    biometricOn().then(setBio);
  }, [profile?.employee_id]);

  if (!e) return <Loading />;
  return (
    <Screen>
      <Title sub={t.appEmployee}>{e.full_name}</Title>
      <Card>
        <Row label={t.staffNo} value={String(e.staff_no)} />
        <Row label={t.job} value={e.job_roles?.name ?? ''} />
        <Row label={t.joined} value={formatDate(e.joined_on)} />
        <Row label={t.phone} value={e.phone} />
        <Row label={t.email} value={e.email ?? ''} />
      </Card>
      <T style={{ color: '#4A5B56', marginBottom: 8 }}>Something wrong? Tell HR to change it.</T>
      {bioAvailable && (
        <Button
          label={bio ? 'Fingerprint unlock: on. Turn off' : 'Turn on fingerprint unlock'}
          kind="quiet"
          onPress={async () => { await setBiometricOn(!bio); setBio(!bio); }}
        />
      )}
      <Button label={t.back} kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
