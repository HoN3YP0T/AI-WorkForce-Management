'use client';
import { useEffect, useState } from 'react';
import { getCompanyProfile, saveCompanyProfile, type CompanyProfile } from '@workforce/api';
import { InvoiceTabs } from '@/components/invoice-tabs';
import { Field, FormMessage, formObject } from '@/components/ui';
import { supabase } from '@/lib/supabase';

/** The company that sends the invoices. Issued invoices keep the details they were issued with. */
export default function CompanyPage() {
  const [c, setC] = useState<CompanyProfile | null | undefined>();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ error?: string; ok?: string }>({});
  useEffect(() => { getCompanyProfile(supabase()).then(setC).catch((e) => setMsg({ error: e.message })); }, []);

  const save = async (f: Record<string, string>) => {
    setBusy(true); setMsg({});
    try {
      const trn = (f.trn ?? '').replace(/\s/g, '');
      const iban = (f.iban ?? '').replace(/\s/g, '').toUpperCase();
      if (trn && !/^\d{15}$/.test(trn)) throw new Error('A VAT number has 15 digits.');
      if (iban && !/^AE\d{21}$/.test(iban)) throw new Error('A UAE IBAN is AE and 21 digits.');
      await saveCompanyProfile(supabase(), {
        legal_name: f.legal_name ?? '', trn: trn || null, licence_no: f.licence_no || null, address: f.address ?? '', city: f.city || 'Dubai', phone: f.phone || null, email: f.email || null,
        bank_name: f.bank_name || null, iban: iban || null, invoice_prefix: f.invoice_prefix ?? 'INV-', credit_prefix: f.credit_prefix ?? 'CN-',
        vat_bp: trn ? 500 : 0, payment_days: Number(f.payment_days || 30),
      });
      setC(await getCompanyProfile(supabase())); setMsg({ ok: 'Saved. New invoices use these details.' });
    } catch (e) { setMsg({ error: e instanceof Error ? e.message : String(e) }); }
    setBusy(false);
  };

  return (
    <>
      <div className="head"><div><h1>Your company</h1><p>These details are printed on every invoice.</p></div></div>
      <InvoiceTabs />
      <FormMessage error={msg.error} ok={msg.ok} />
      {c === undefined ? !msg.error && <p className="muted">Loading</p> : (
        <form className="card" onSubmit={(e) => { e.preventDefault(); save(formObject(e.currentTarget)); }}>
          <div className="form">
            <Field label="Company name on the trade licence" name="legal_name" defaultValue={c?.legal_name ?? ''} required minLength={2} />
            <Field label="Trade licence number" name="licence_no" defaultValue={c?.licence_no ?? ''} />
            <Field label="VAT number (TRN)" name="trn" inputMode="numeric" placeholder="15 digits" defaultValue={c?.trn ?? ''} />
            <Field label="Address" name="address" defaultValue={c?.address ?? ''} required minLength={5} />
            <Field label="Emirate" name="city" defaultValue={c?.city ?? 'Dubai'} required />
            <Field label="Phone" name="phone" type="tel" defaultValue={c?.phone ?? ''} />
            <Field label="Email" name="email" type="email" defaultValue={c?.email ?? ''} />
            <Field label="Bank" name="bank_name" defaultValue={c?.bank_name ?? ''} />
            <Field label="IBAN" name="iban" placeholder="AE and 21 digits" defaultValue={c?.iban ?? ''} />
            <Field label="Days to pay" name="payment_days" type="number" min={0} max={180} defaultValue={String(c?.payment_days ?? 30)} required />
            <Field label="Invoice numbers start with" name="invoice_prefix" pattern="[A-Za-z0-9\/\-]{0,12}" defaultValue={c?.invoice_prefix ?? 'INV-'} />
            <Field label="Credit note numbers start with" name="credit_prefix" pattern="[A-Za-z0-9\/\-]{0,12}" defaultValue={c?.credit_prefix ?? 'CN-'} />
          </div>
          <p className="muted" style={{ marginTop: 14 }}>With a VAT number, invoices add 5% VAT. Without one, no VAT is added.</p>
          <button className="btn dark" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </form>
      )}
    </>
  );
}
