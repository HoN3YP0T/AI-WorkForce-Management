import { getEmployee, updateEmployee, type Employee } from '@workforce/api';
import { Button, Loading, Message, Screen, Title, supabase } from '@workforce/mobile';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StaffForm, valuesFrom } from '../../../lib/staff-form';

/** Edit a staff member: details and designation (job). Owner and HR. */
export default function EditStaff() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [e, setE] = useState<Employee | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { getEmployee(supabase(), id).then(setE).catch((x) => setError(x.message)); }, [id]);
  if (error) return <Screen><Message error={error} /><Button label="Back" kind="quiet" onPress={() => router.back()} /></Screen>;
  if (!e) return <Loading />;
  return (
    <Screen>
      <Title sub={`ID ${e.staff_no}`}>Edit {e.full_name.split(' ')[0]}</Title>
      <StaffForm initial={valuesFrom(e)} staffNo={e.staff_no} label="Save changes"
        onSave={async (input) => { await updateEmployee(supabase(), e.id, input); router.back(); }} />
      <Button label="Cancel" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
