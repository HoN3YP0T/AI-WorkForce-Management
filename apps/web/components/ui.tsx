'use client';
import { formatDate } from '@workforce/validation';

export function Field(props: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  const { label, ...rest } = props;
  return (
    <label className="field">
      {label}
      <input {...rest} />
    </label>
  );
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement> & { label: string; options: { value: string; label: string }[] }) {
  const { label, options, ...rest } = props;
  return (
    <label className="field">
      {label}
      <select {...rest}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Expiry shown in words and colour, never colour alone. */
export function ExpiryBadge({ daysLeft }: { daysLeft: number }) {
  if (daysLeft < 0) return <span className="badge bad">Expired</span>;
  if (daysLeft <= 30) return <span className="badge bad">{daysLeft === 1 ? '1 day left' : `${daysLeft} days left`}</span>;
  if (daysLeft <= 90) return <span className="badge">{`${daysLeft} days left`}</span>;
  return <span className="badge good">Valid</span>;
}

export function DateText({ value }: { value: string | null | undefined }) {
  return <>{value ? formatDate(value) : '—'}</>;
}

export function FormMessage({ error, ok }: { error?: string | null; ok?: string | null }) {
  if (error) return <p className="error" role="alert">{error}</p>;
  if (ok) return <p className="ok" role="status">{ok}</p>;
  return null;
}

/** Read a <form> into a plain object of strings. */
export function formObject(form: HTMLFormElement): Record<string, string> {
  const out: Record<string, string> = {};
  new FormData(form).forEach((v, k) => {
    if (typeof v === 'string') out[k] = v;
  });
  return out;
}

export function firstIssue(err: { issues: { message: string }[] }): string {
  return err.issues[0]?.message ?? 'Please check the form';
}
