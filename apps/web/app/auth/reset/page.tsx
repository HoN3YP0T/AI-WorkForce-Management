'use client';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Field, FormMessage, formObject } from '@/components/ui';
import { SkyPage } from '@/components/sky-page';
import { supabase } from '@/lib/supabase';

function ResetForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  // The reset email link arrives with a one-time code. Swap it for a session first.
  useEffect(() => {
    const code = params.get('code');
    (async () => {
      const db = supabase();
      if (code) {
        const { error } = await db.auth.exchangeCodeForSession(code);
        if (error) setError('This link has expired or was opened on another device. Ask for a new reset link here, on this device.');
      }
      const { data } = await db.auth.getSession();
      if (!data.session && !code) setError('Open this page from the link in your reset email.');
      setReady(true);
    })();
  }, [params]);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = formObject(e.currentTarget);
    if ((f.password ?? '').length < 8) return setError('Use at least 8 letters or numbers');
    if (f.password !== f.again) return setError('The two passwords are not the same');
    const { error } = await supabase().auth.updateUser({ password: f.password });
    if (error) return setError(error.message);
    router.replace('/staff');
  }
  return (
    <SkyPage>
      <form className="card narrow" onSubmit={submit} style={{ display: 'grid', gap: 16 }}>
        <h2>Set a new password</h2>
        <Field label="New password" name="password" type="password" autoComplete="new-password" required />
        <Field label="New password again" name="again" type="password" autoComplete="new-password" required />
        <FormMessage error={error} />
        <button className="btn dark" disabled={!ready}>Save password</button>
      </form>
    </SkyPage>
  );
}

export default function ResetPage() {
  return (
    <Suspense>
      <ResetForm />
    </Suspense>
  );
}
