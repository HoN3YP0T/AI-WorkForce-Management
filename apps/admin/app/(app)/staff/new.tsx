import { addPayTerms, createEmployee } from '@workforce/api';
import { Button, Input, Screen, Title, supabase } from '@workforce/mobile';
import { aedToFils } from '@workforce/validation';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StaffForm, valuesFrom } from '../../../lib/staff-form';

/** Add a staff member with their starting salary. Owner and HR. */
export default function NewStaff() {
  const [staffNo, setStaffNo] = useState<number | null>(null);
  const [basic, setBasic] = useState('');
  const [allow, setAllow] = useState('');
  useEffect(() => {
    supabase().from('employees').select('staff_no').order('staff_no', { ascending: false }).limit(1)
      .then(({ data }) => setStaffNo(((data?.[0] as { staff_no: number } | undefined)?.staff_no ?? 1000) + 1));
  }, []);
  if (staffNo === null) return null;
  return (
    <Screen>
      <Title sub={`New staff number ${staffNo}`}>Add staff</Title>
      <StaffForm initial={valuesFrom(null)} staffNo={staffNo} label="Add staff"
        extra={<>
          <Input label="Basic salary (AED a month)" value={basic} onChangeText={setBasic} keyboardType="decimal-pad" />
          <Input label="Allowances (AED a month)" value={allow} onChangeText={setAllow} keyboardType="decimal-pad" />
        </>}
        onSave={async (input) => {
          const b = aedToFils(basic || '0'); const a = aedToFils(allow || '0');
          if (b <= 0) throw new Error('Enter the basic salary');
          const db = supabase();
          const id = await createEmployee(db, input);
          await addPayTerms(db, id, { valid_from: input.joined_on, basic_fils: b, allowances_fils: a });
          router.replace(`/staff/${id}`);
        }} />
      <Button label="Cancel" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
