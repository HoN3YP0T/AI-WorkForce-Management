import { getHousing, type Housing } from '@workforce/api';
import { Button, Card, Loading, Message, Row, Screen, T, Title, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';

/** Where I live and where the bus picks me up. The office keeps it up to date. */
export default function HousingPage() {
  const { profile } = useAuth();
  const [h, setH] = useState<Housing | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (profile?.employee_id) getHousing(supabase(), profile.employee_id).then(setH).catch((e) => setError(e.message));
  }, [profile?.employee_id]);
  if (h === undefined && !error) return <Loading />;
  return (
    <Screen>
      <Title sub="Kept up to date by the office">Housing and transport</Title>
      <Message error={error} />
      {h ? (
        <>
          <Card>
            <T style={{ fontWeight: '700', fontSize: 18, marginBottom: 4 }}>Where I live</T>
            <Row label="Building" value={h.building ?? 'Not set'} />
            <Row label="Room" value={h.room ?? 'Not set'} />
            <Row label="Area" value={h.area ?? 'Not set'} />
          </Card>
          <Card>
            <T style={{ fontWeight: '700', fontSize: 18, marginBottom: 4 }}>Company bus</T>
            <Row label="Pickup place" value={h.pickup_place ?? 'Not set'} />
            <Row label="Usual pickup time" value={h.pickup_time ?? 'Not set'} />
            <T style={{ color: colors.textSecondary, marginTop: 6 }}>Each duty shows its own pickup time on Home.</T>
          </Card>
          {h.note ? <Card><T>{h.note}</T></Card> : null}
        </>
      ) : <T style={{ color: colors.textSecondary, marginBottom: 12 }}>The office has not added your housing yet. Message them if you need it.</T>}
      <Button label="Message the office" kind="plain" onPress={() => router.push('/help')} />
      <Button label="Back" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
