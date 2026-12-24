import { listJobRoles, type Employee, type JobRole } from '@workforce/api';
import { Button, Input, Message, T, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { employeeInputSchema, type EmployeeInput } from '@workforce/validation';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

export type StaffFormValues = { full_name: string; phone: string; email: string; nationality: string; job_role_id: string; joined_on: string };

export function valuesFrom(e?: Employee | null): StaffFormValues {
  return {
    full_name: e?.full_name ?? '', phone: e?.phone ?? '', email: e?.email ?? '', nationality: e?.nationality ?? '',
    job_role_id: e?.job_role_id ?? '', joined_on: e?.joined_on ?? new Date().toISOString().slice(0, 10),
  };
}

/** Name, phone, email, nationality, job (designation) and joining date. The database checks who may save. */
export function StaffForm({ initial, staffNo, label, onSave, extra }: {
  initial: StaffFormValues; staffNo: number; label: string;
  onSave: (input: EmployeeInput) => Promise<void>; extra?: React.ReactNode;
}) {
  const [v, setV] = useState(initial);
  const [jobs, setJobs] = useState<JobRole[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { listJobRoles(supabase()).then(setJobs).catch((e) => setError(e.message)); }, []);
  const set = (k: keyof StaffFormValues) => (x: string) => setV({ ...v, [k]: x });

  const save = async () => {
    const parsed = employeeInputSchema.safeParse({ ...v, staff_no: staffNo, preferred_language: 'en' });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the form'); return; }
    setBusy(true); setError(null);
    try { await onSave(parsed.data); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };

  return (
    <View>
      <Input label="Full name" value={v.full_name} onChangeText={set('full_name')} autoCapitalize="words" />
      <T style={s.label}>Designation</T>
      <View style={s.chips}>
        {jobs.map((j) => {
          const on = v.job_role_id === j.id;
          return (
            <Pressable key={j.id} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => setV({ ...v, job_role_id: j.id })}
              style={[s.chip, on && { backgroundColor: colors.main }]}>
              <T style={{ fontWeight: '600', color: on ? '#FFFFFF' : colors.text }}>{j.name}</T>
            </Pressable>
          );
        })}
      </View>
      <Input label="Phone" value={v.phone} onChangeText={set('phone')} keyboardType="phone-pad" placeholder="+971 50 123 4567" />
      <Input label="Email (optional, used for the app login)" value={v.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" />
      <Input label="Nationality (optional)" value={v.nationality} onChangeText={set('nationality')} />
      <Input label="Joined on (YYYY-MM-DD)" value={v.joined_on} onChangeText={set('joined_on')} />
      {extra}
      <Message error={error} />
      <Button label={label} busy={busy} onPress={save} />
    </View>
  );
}

const s = StyleSheet.create({
  label: { fontSize: 14, color: colors.textSecondary, marginBottom: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  chip: { minHeight: 44, paddingHorizontal: 16, borderRadius: 14, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, justifyContent: 'center' },
});
