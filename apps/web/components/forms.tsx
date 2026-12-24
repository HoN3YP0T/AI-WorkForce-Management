'use client';
import { useState } from 'react';
import { formObject } from './ui';

/** Submit a form through an async step; a returned string is shown as the problem. */
export function useSubmit(fn: (f: Record<string, string>, form: HTMLFormElement) => Promise<string | void>, onDone: () => void) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const problem = await fn(formObject(e.currentTarget), e.currentTarget);
      if (problem) setError(problem);
      else onDone();
    } catch (x) {
      setError(x instanceof Error ? x.message : String(x));
    } finally {
      setBusy(false);
    }
  };
  return { error, busy, submit };
}

export function FormButtons({ busy, onCancel, label }: { busy: boolean; onCancel: () => void; label: string }) {
  return (
    <div className="row" style={{ marginTop: 16 }}>
      <button className="btn dark" disabled={busy}>{label}</button>
      <button type="button" className="btn quiet" onClick={onCancel}>Cancel</button>
    </div>
  );
}
