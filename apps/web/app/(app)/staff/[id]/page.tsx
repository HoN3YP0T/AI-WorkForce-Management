'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import {
  addBankAccount, addDocument, addPayTerms, addWarning, documentLink, getEmployee, idPhotoLink, setIdPhoto, listBankAccounts, listDocuments,
  listJobRoles, listPayTerms, listWarnings, markLeft, updateEmployee,
  type BankAccount, type Employee, type JobRole, type PayTerms, type StaffDocument, type Warning,
} from '@workforce/api';
import {
  DOC_LABELS, DOC_TYPES, aedToFils, bankInputSchema, daysBetween, documentInputSchema, dubaiToday, employeeInputSchema, formatAed,
} from '@workforce/validation';
import { can, useProfile } from '@/components/session';
import { DateText, ExpiryBadge, Field, FormMessage, Select, firstIssue, formObject } from '@/components/ui';
import { StaffRequestSections } from '@/components/staff-requests';
import { StaffPaySection } from '@/components/staff-pay';
import { supabase } from '@/lib/supabase';

type Data = { e: Employee; docs: StaffDocument[]; pay: PayTerms[]; bank: BankAccount[]; warnings: Warning[]; jobs: JobRole[] };

export default function StaffRecordPage() {
  const { id } = useParams<{ id: string }>();
  const p = useProfile();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<null | 'edit' | 'doc' | 'pay' | 'bank' | 'warning' | 'left'>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);

  const load = useCallback(async () => {
    const db = supabase();
    const e = await getEmployee(db, id);
    if (!e) return setError('Staff not found, or you do not have access.');
    const [docs, pay, bank, warnings, jobs] = await Promise.all([
      listDocuments(db, id), listPayTerms(db, id), listBankAccounts(db, id), listWarnings(db, id), listJobRoles(db),
    ]);
    setData({ e, docs, pay, bank, warnings, jobs });
    setPhoto(e.photo_path ? await idPhotoLink(db, e.photo_path).catch(() => null) : null);
  }, [id]);

  useEffect(() => { load().catch((x) => setError(x.message)); }, [load]);

  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">Loading</p>;
  const { e, docs, pay, bank, warnings, jobs } = data;
  const today = dubaiToday();
  const hrLike = can(p, 'owner', 'hr');
  const current = pay[0];

  const done = async () => { setOpen(null); await load(); };

  return (
    <>
      <div className="head">
        <div>
          <p style={{ margin: 0 }}><Link href="/staff">Staff</Link></p>
          <div className="row" style={{ alignItems: 'center', gap: 14 }}>
            {photo
              ? <img src={photo} alt={`ID photo of ${e.full_name}`} style={{ width: 64, height: 64, borderRadius: 16, objectFit: 'cover' }} />
              : <div aria-hidden="true" style={{ width: 64, height: 64, borderRadius: 16, background: 'var(--main)', color: 'var(--highlight)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 22 }}>
                  {e.full_name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</div>}
            <h1>{e.full_name}</h1>
          </div>
          <p>{e.job_roles?.name}, ID {e.staff_no}, joined <DateText value={e.joined_on} />{e.status === 'left' && <> · <span className="warn">Left on <DateText value={e.left_on} /></span></>}</p>
        </div>
        <div className="row">
          <a className="btn plain" href={`tel:${e.phone.replace(/\s/g, '')}`}>Call</a>
          <a className="btn plain" href={`sms:${e.phone.replace(/\s/g, '')}`}>Message</a>
          {hrLike && (
            <label className="btn plain" style={{ cursor: 'pointer' }}>
              {photoBusy ? 'Saving photo' : photo ? 'Change ID photo' : 'Add ID photo'}
              <input type="file" accept="image/jpeg,image/png" style={{ display: 'none' }} disabled={photoBusy} onChange={async (ev) => {
                const f = ev.target.files?.[0];
                ev.target.value = '';
                if (!f) return;
                setPhotoBusy(true);
                try { await setIdPhoto(supabase(), e.id, f, f.type || 'image/jpeg'); await load(); }
                catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setPhotoBusy(false); }
              }} />
            </label>
          )}
          {hrLike && <button className="btn primary" onClick={() => setOpen('edit')}>Edit details</button>}
        </div>
      </div>

      {open === 'edit' && <EditDetails e={e} jobs={jobs} onDone={done} onCancel={() => setOpen(null)} />}

      <div className="grid2">
        <section className="card">
          <h2>Details</h2>
          <dl className="facts" style={{ marginTop: 16 }}>
            <div><dt>Mobile</dt><dd>{e.phone}</dd></div>
            <div><dt>Email</dt><dd>{e.email ?? '—'}</dd></div>
            <div><dt>Nationality</dt><dd>{e.nationality ?? '—'}</dd></div>
            <div><dt>Date of birth</dt><dd><DateText value={e.date_of_birth} /></dd></div>
          </dl>
          {!e.email && <p className="muted" style={{ marginTop: 16 }}>Add an email so this person can log in to MyWorkforce.</p>}
        </section>

        {(can(p, 'owner', 'hr', 'accountant')) && (
          <section className="card">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h2>Pay</h2>
              <button className="btn quiet" onClick={() => setOpen('pay')}>Change salary</button>
            </div>
            {current ? (
              <dl className="facts" style={{ marginTop: 16 }}>
                <div><dt>Basic</dt><dd>{formatAed(current.basic_fils, { prefix: true })}</dd></div>
                <div><dt>Allowances</dt><dd>{formatAed(current.allowances_fils, { prefix: true })}</dd></div>
                <div><dt>From</dt><dd><DateText value={current.valid_from} /></dd></div>
              </dl>
            ) : <p className="muted">No salary set.</p>}
            {pay.length > 1 && <p className="muted" style={{ marginTop: 12 }}>{pay.length - 1} earlier salary {pay.length === 2 ? 'record' : 'records'} kept.</p>}
            {open === 'pay' && <PayForm employeeId={e.id} onDone={done} onCancel={() => setOpen(null)} />}

            <div className="row" style={{ justifyContent: 'space-between', marginTop: 24 }}>
              <h2>Salary paid to</h2>
              <button className="btn quiet" onClick={() => setOpen('bank')}>{bank.length || !can(p, 'owner', 'accountant') ? 'Change' : 'Add'}</button>
            </div>
            {can(p, 'owner', 'accountant') ? (
              bank[0] ? (
                <dl className="facts" style={{ marginTop: 16 }}>
                  <div><dt>{bank[0].method === 'bank' ? 'Bank account (IBAN)' : 'Salary card'}</dt><dd>{bank[0].iban_or_card_no}</dd></div>
                  <div><dt>Routing code</dt><dd>{bank[0].bank_routing_code ?? '—'}</dd></div>
                </dl>
              ) : <p className="muted">Not set.</p>
            ) : <p className="muted">Only the owner and accountant can see bank details. You can add new ones.</p>}
            {open === 'bank' && <BankForm employeeId={e.id} onDone={done} onCancel={() => setOpen(null)} />}
          </section>
        )}
      </div>

      <section className="card" style={{ marginTop: 20 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2>Documents</h2>
          {hrLike && <button className="btn quiet" onClick={() => setOpen('doc')}>Add document</button>}
        </div>
        {open === 'doc' && <DocForm employeeId={e.id} onDone={done} onCancel={() => setOpen(null)} />}
        <div className="scroll">
          <table className="list">
            <thead><tr><th>Document</th><th>Number</th><th>Expires</th><th>Status</th><th>Scan</th></tr></thead>
            <tbody>
              {docs.map((d) => (
                <tr key={d.id}>
                  <td>{DOC_LABELS[d.doc_type]}</td>
                  <td>{d.number ?? '—'}</td>
                  <td><DateText value={d.expires_on} /></td>
                  <td><ExpiryBadge daysLeft={daysBetween(today, d.expires_on)} /></td>
                  <td>{d.file_path ? <OpenScan path={d.file_path} /> : <span className="muted">None</span>}</td>
                </tr>
              ))}
              {docs.length === 0 && <tr><td colSpan={5} className="muted">No documents yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      {can(p, 'owner', 'hr', 'operations') && (
        <section className="card" style={{ marginTop: 20 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2>Warnings</h2>
            {hrLike && <button className="btn quiet" onClick={() => setOpen('warning')}>Add warning</button>}
          </div>
          {open === 'warning' && <WarningForm employeeId={e.id} onDone={done} onCancel={() => setOpen(null)} />}
          {warnings.length ? (
            <ul>{warnings.map((w) => <li key={w.id}><DateText value={w.issued_on} />: {w.reason}</li>)}</ul>
          ) : <p className="muted">No warnings.</p>}
        </section>
      )}

      {can(p, 'owner', 'hr', 'operations', 'accountant') && <StaffRequestSections employeeId={e.id} />}
      {can(p, 'owner', 'accountant') && <StaffPaySection employeeId={e.id} />}

      {hrLike && e.status === 'active' && (
        <section className="card" style={{ marginTop: 20 }}>
          <h2>Leaving the company</h2>
          <p className="muted">Marking someone as left stops new duties and their app login. Their records and any amount owed are kept.</p>
          {open === 'left' ? <LeftForm employeeId={e.id} onDone={done} onCancel={() => setOpen(null)} />
            : <button className="btn danger" onClick={() => setOpen('left')}>Mark as left</button>}
        </section>
      )}
    </>
  );
}

function OpenScan({ path }: { path: string }) {
  return (
    <button className="btn quiet" onClick={async () => window.open(await documentLink(supabase(), path), '_blank', 'noopener')}>
      Open
    </button>
  );
}

type FormProps = { employeeId: string; onDone: () => void; onCancel: () => void };

function useSubmit(fn: (f: Record<string, string>, form: HTMLFormElement) => Promise<string | void>, onDone: () => void) {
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

function Buttons({ busy, onCancel, label }: { busy: boolean; onCancel: () => void; label: string }) {
  return (
    <div className="row" style={{ marginTop: 16 }}>
      <button className="btn dark" disabled={busy}>{label}</button>
      <button type="button" className="btn quiet" onClick={onCancel}>Cancel</button>
    </div>
  );
}

function EditDetails({ e, jobs, onDone, onCancel }: { e: Employee; jobs: JobRole[]; onDone: () => void; onCancel: () => void }) {
  const { error, busy, submit } = useSubmit(async (f) => {
    const parsed = employeeInputSchema.safeParse(f);
    if (!parsed.success) return firstIssue(parsed.error);
    await updateEmployee(supabase(), e.id, parsed.data);
  }, onDone);
  return (
    <form className="card" onSubmit={submit} style={{ marginBottom: 20 }}>
      <h2>Edit details</h2>
      <div className="form" style={{ marginTop: 16 }}>
        <Field label="Staff no" name="staff_no" defaultValue={e.staff_no} required />
        <Field label="Full name" name="full_name" defaultValue={e.full_name} required />
        <Field label="Mobile number" name="phone" defaultValue={e.phone} required />
        <Field label="Email" name="email" type="email" defaultValue={e.email ?? ''} />
        <Select label="Job" name="job_role_id" defaultValue={e.job_role_id} options={jobs.map((j) => ({ value: j.id, label: j.name }))} />
        <Field label="Joined on" name="joined_on" type="date" defaultValue={e.joined_on} required />
        <Field label="Nationality" name="nationality" defaultValue={e.nationality ?? ''} />
        <Field label="Date of birth" name="date_of_birth" type="date" defaultValue={e.date_of_birth ?? ''} />
        <Select label="Language for the app" name="preferred_language" defaultValue={e.preferred_language} options={[
          { value: 'en', label: 'English' }, { value: 'ar', label: 'Arabic' }, { value: 'hi', label: 'Hindi' },
          { value: 'ur', label: 'Urdu' }, { value: 'ne', label: 'Nepali' }, { value: 'tl', label: 'Tagalog' }]} />
      </div>
      <FormMessage error={error} />
      <Buttons busy={busy} onCancel={onCancel} label="Save changes" />
    </form>
  );
}

function DocForm({ employeeId, onDone, onCancel }: FormProps) {
  const { error, busy, submit } = useSubmit(async (f, form) => {
    const parsed = documentInputSchema.safeParse(f);
    if (!parsed.success) return firstIssue(parsed.error);
    const input = form.elements.namedItem('scan') as HTMLInputElement;
    const file = input.files?.[0];
    if (file && file.size > 10 * 1024 * 1024) return 'The scan must be smaller than 10 MB';
    await addDocument(supabase(), employeeId, parsed.data, file ? { body: file, name: file.name, contentType: file.type } : undefined);
  }, onDone);
  return (
    <form onSubmit={submit} style={{ margin: '16px 0' }}>
      <div className="form">
        <Select label="Document" name="doc_type" options={DOC_TYPES.map((t) => ({ value: t, label: DOC_LABELS[t] }))} />
        <Field label="Number" name="number" />
        <Field label="Issued on" name="issued_on" type="date" />
        <Field label="Expires on" name="expires_on" type="date" required />
        <label className="field">Scan (photo or PDF)<input name="scan" type="file" accept="image/*,application/pdf" /></label>
      </div>
      <FormMessage error={error} />
      <Buttons busy={busy} onCancel={onCancel} label="Save document" />
    </form>
  );
}

function PayForm({ employeeId, onDone, onCancel }: FormProps) {
  const { error, busy, submit } = useSubmit(async (f) => {
    let basic: number, allowances: number;
    try {
      basic = aedToFils(f.basic ?? '');
      allowances = f.allowances ? aedToFils(f.allowances) : 0;
    } catch {
      return 'Enter amounts in AED, for example 1,440';
    }
    if (!f.valid_from) return 'Choose the date the new salary starts';
    await addPayTerms(supabase(), employeeId, { valid_from: f.valid_from, basic_fils: basic, allowances_fils: allowances });
  }, onDone);
  return (
    <form onSubmit={submit} style={{ marginTop: 16 }}>
      <p className="muted">The old salary is kept. The new one applies from the date you choose.</p>
      <div className="form">
        <Field label="Basic salary (AED a month)" name="basic" inputMode="decimal" required />
        <Field label="Allowances (AED a month)" name="allowances" inputMode="decimal" />
        <Field label="Starts on" name="valid_from" type="date" defaultValue={dubaiToday()} required />
      </div>
      <FormMessage error={error} />
      <Buttons busy={busy} onCancel={onCancel} label="Save salary" />
    </form>
  );
}

function BankForm({ employeeId, onDone, onCancel }: FormProps) {
  const { error, busy, submit } = useSubmit(async (f) => {
    const parsed = bankInputSchema.safeParse(f);
    if (!parsed.success) return firstIssue(parsed.error);
    await addBankAccount(supabase(), employeeId, parsed.data);
  }, onDone);
  return (
    <form onSubmit={submit} style={{ marginTop: 16 }}>
      <div className="form">
        <Select label="Paid by" name="method" options={[{ value: 'salary_card', label: 'Salary card' }, { value: 'bank', label: 'Bank account' }]} />
        <Field label="IBAN or card number" name="iban_or_card_no" required />
        <Field label="Bank routing code" name="bank_routing_code" />
        <Field label="From" name="valid_from" type="date" defaultValue={dubaiToday()} required />
      </div>
      <FormMessage error={error} />
      <Buttons busy={busy} onCancel={onCancel} label="Save" />
    </form>
  );
}

function WarningForm({ employeeId, onDone, onCancel }: FormProps) {
  const { error, busy, submit } = useSubmit(async (f) => {
    if ((f.reason ?? '').trim().length < 3) return 'Write the reason';
    await addWarning(supabase(), employeeId, f.issued_on || dubaiToday(), f.reason!.trim());
  }, onDone);
  return (
    <form onSubmit={submit} style={{ margin: '16px 0' }}>
      <div className="form">
        <Field label="Date" name="issued_on" type="date" defaultValue={dubaiToday()} required />
        <Field label="Reason" name="reason" required />
      </div>
      <FormMessage error={error} />
      <Buttons busy={busy} onCancel={onCancel} label="Save warning" />
    </form>
  );
}

function LeftForm({ employeeId, onDone, onCancel }: FormProps) {
  const { error, busy, submit } = useSubmit(async (f) => {
    if (!f.left_on) return 'Choose the last day';
    if ((f.reason ?? '').trim().length < 3) return 'Write the reason';
    await markLeft(supabase(), employeeId, f.left_on, f.reason!.trim());
  }, onDone);
  return (
    <form onSubmit={submit}>
      <div className="form">
        <Field label="Last day" name="left_on" type="date" defaultValue={dubaiToday()} required />
        <Field label="Reason" name="reason" required />
      </div>
      <FormMessage error={error} />
      <Buttons busy={busy} onCancel={onCancel} label="Mark as left" />
    </form>
  );
}
