'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { addPayTerms, createEmployee, listJobRoles, type JobRole } from '@workforce/api';
import { aedToFils, dubaiToday, employeeInputSchema } from '@workforce/validation';
import { Field, FormMessage, Select, firstIssue, formObject } from '@/components/ui';
import { supabase } from '@/lib/supabase';

export default function NewStaffPage() {
  const router = useRouter();
  const [jobs, setJobs] = useState<JobRole[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { listJobRoles(supabase()).then(setJobs); }, []);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const f = formObject(e.currentTarget);
    const parsed = employeeInputSchema.safeParse(f);
    if (!parsed.success) return setError(firstIssue(parsed.error));
    let basic: number, allowances: number;
    try {
      basic = aedToFils(f.basic ?? '');
      allowances = f.allowances ? aedToFils(f.allowances) : 0;
    } catch {
      return setError('Enter the salary in AED, for example 1,440');
    }
    setBusy(true);
    try {
      const db = supabase();
      const id = await createEmployee(db, parsed.data);
      await addPayTerms(db, id, { valid_from: parsed.data.joined_on, basic_fils: basic, allowances_fils: allowances });
      router.replace(`/staff/${id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <>
      <div className="head"><div><h1>Add staff</h1><p>Documents, bank details and skills are added on the next page.</p></div></div>
      <form className="card" onSubmit={submit}>
        <div className="form">
          <Field label="Staff no" name="staff_no" inputMode="numeric" required />
          <Field label="Full name" name="full_name" required />
          <Field label="Mobile number" name="phone" type="tel" placeholder="+971 50 123 4567" required />
          <Field label="Email (needed to log in to MyWorkforce)" name="email" type="email" />
          <Select label="Job" name="job_role_id" required options={[{ value: '', label: 'Choose' }, ...jobs.map((j) => ({ value: j.id, label: j.name }))]} />
          <Field label="Joined on" name="joined_on" type="date" defaultValue={dubaiToday()} required />
          <Field label="Nationality" name="nationality" />
          <Field label="Date of birth" name="date_of_birth" type="date" />
          <Field label="Basic salary (AED a month)" name="basic" inputMode="decimal" required />
          <Field label="Allowances (AED a month)" name="allowances" inputMode="decimal" />
          <Select label="Language for the app" name="preferred_language" options={[
            { value: 'en', label: 'English' }, { value: 'ar', label: 'Arabic' }, { value: 'hi', label: 'Hindi' },
            { value: 'ur', label: 'Urdu' }, { value: 'ne', label: 'Nepali' }, { value: 'tl', label: 'Tagalog' }]} />
        </div>
        <FormMessage error={error} />
        <div className="row" style={{ marginTop: 20 }}>
          <button className="btn dark" disabled={busy}>Save staff</button>
        </div>
      </form>
    </>
  );
}
