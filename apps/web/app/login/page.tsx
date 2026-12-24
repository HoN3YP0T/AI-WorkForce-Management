'use client';
import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { friendlyError } from '@workforce/api';
import { emailSchema } from '@workforce/validation';
import { Field, FormMessage, formObject } from '@/components/ui';
import { SkyPage } from '@/components/sky-page';
import { supabase } from '@/lib/supabase';

type Mode = 'login' | 'create' | 'forgot';

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [mode, setMode] = useState<Mode>('login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(params.get('link') === 'expired' ? 'That link has expired. Ask for a new one.' : null);
  const [ok, setOk] = useState<string | null>(params.get('confirmed') ? 'Your email is confirmed. Log in below. Staff can now log in on the MyWorkforce app.' : null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setOk(null);
    const f = formObject(e.currentTarget);
    const email = emailSchema.safeParse(f.email);
    if (!email.success) return setError('Enter a valid email address');
    const db = supabase();
    setBusy(true);
    try {
      if (mode === 'forgot') {
        const { error } = await db.auth.resetPasswordForEmail(email.data, { redirectTo: `${location.origin}/auth/reset` });
        if (error) throw error;
        setOk('Check your email for a link to set a new password.');
      } else if (mode === 'create') {
        if ((f.password ?? '').length < 8) throw new Error('Use at least 8 letters or numbers for the password');
        const { error } = await db.auth.signUp({ email: email.data, password: f.password ?? '', options: { emailRedirectTo: `${location.origin}/login?confirmed=1` } });
        if (error) throw error;
        setOk('Check your email and press the link to confirm your account. Then log in here.');
        setMode('login');
      } else {
        const { error } = await db.auth.signInWithPassword({ email: email.data, password: f.password ?? '' });
        if (error) throw error;
        router.replace('/staff');
      }
    } catch (err) {
      const m = err instanceof Error ? err.message : String(err);
      setError(m.includes('Invalid login') ? 'Email or password is wrong.' : m.includes('Email not confirmed') ? 'Confirm your email first. Check your inbox.' : friendlyError(m));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SkyPage>
      <form className="card narrow" onSubmit={submit} style={{ display: 'grid', gap: 16 }}>
        <img src="/workforce-ops-icon.svg" alt="" aria-hidden="true" width={64} height={64} style={{ borderRadius: 18, marginBottom: 12 }} />
        <h1 style={{ fontSize: 32 }}>Workforce Ops</h1>
        <p className="muted" style={{ margin: 0 }}>
          {mode === 'create' ? 'Create your office account. Your email must be invited by the owner.' : mode === 'forgot' ? 'We will email you a link.' : 'Log in to the office website.'}
        </p>
        <Field label="Email" name="email" type="email" autoComplete="email" required />
        {mode !== 'forgot' && <Field label="Password" name="password" type="password" autoComplete={mode === 'create' ? 'new-password' : 'current-password'} required />}
        <FormMessage error={error} ok={ok} />
        <button className="btn dark" disabled={busy}>
          {mode === 'login' ? 'Log in' : mode === 'create' ? 'Create account' : 'Send reset link'}
        </button>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <button type="button" className="btn quiet" onClick={() => setMode(mode === 'create' ? 'login' : 'create')}>
            {mode === 'create' ? 'I already have an account' : 'First time? Create account'}
          </button>
          {mode === 'login' && (
            <button type="button" className="btn quiet" onClick={() => setMode('forgot')}>
              Forgot password
            </button>
          )}
        </div>
      </form>
    </SkyPage>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
