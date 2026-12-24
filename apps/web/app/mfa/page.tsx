'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Field, FormMessage, formObject } from '@/components/ui';
import { SkyPage } from '@/components/sky-page';
import { supabase } from '@/lib/supabase';

/** Two-step login for Owner, HR and Accountant: a 6-digit code from an authenticator app. */
export default function MfaPage() {
  const router = useRouter();
  const [factorId, setFactorId] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const db = supabase();
      const { data } = await db.auth.mfa.listFactors();
      const verified = data?.totp.find((f) => f.status === 'verified');
      if (verified) return setFactorId(verified.id);
      // Remove half-finished set-ups, then start a new one.
      for (const f of data?.all ?? []) if (f.status !== 'verified') await db.auth.mfa.unenroll({ factorId: f.id });
      const { data: en, error } = await db.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Workforce Ops' });
      if (error) return setError(error.message);
      setFactorId(en.id);
      setQr(en.totp.qr_code);
      setSecret(en.totp.secret);
    })();
  }, []);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!factorId) return;
    const code = formObject(e.currentTarget).code?.replace(/\s/g, '') ?? '';
    const { error } = await supabase().auth.mfa.challengeAndVerify({ factorId, code });
    if (error) return setError('That code did not work. Try the newest code.');
    router.replace('/staff');
  }

  return (
    <SkyPage>
      <form className="card narrow" onSubmit={submit} style={{ display: 'grid', gap: 16 }}>
        <h2>Two-step login</h2>
        {qr ? (
          <>
            <p className="muted" style={{ margin: 0 }}>
              Your role needs a second step. Scan this with an authenticator app (for example Google Authenticator), then type the 6-digit code.
            </p>
            {/* Supabase returns the QR code as an SVG data URL. */}
            <img src={qr} alt="QR code for your authenticator app" width={200} height={200} style={{ background: '#fff', padding: 10, borderRadius: 12 }} />
            <p className="muted" style={{ margin: 0, fontSize: 14 }}>Cannot scan? Type this key: {secret}</p>
          </>
        ) : (
          <p className="muted" style={{ margin: 0 }}>Type the 6-digit code from your authenticator app.</p>
        )}
        <Field label="Code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required />
        <FormMessage error={error} />
        <button className="btn dark" disabled={!factorId}>Check code</button>
      </form>
    </SkyPage>
  );
}
