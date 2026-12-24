'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { INVOICE_PROBLEMS, addInvoiceExtra, invoicePreview, issueInvoices, removeInvoiceExtra, type InvoiceDraft } from '@workforce/api';
import { aedToFils } from '@workforce/validation';
import { ask } from '@/components/ask';
import { InvoicePaper, money } from '@/components/invoice-paper';
import { Field, FormMessage, formObject } from '@/components/ui';
import { monthParam, monthTitle, thisMonth } from '@/lib/months';
import { supabase } from '@/lib/supabase';

export default function DraftInvoicePage() {
  return <Suspense><Draft /></Suspense>;
}

/** One hotel's month before it is issued. It follows attendance and rates until then. */
function Draft() {
  const params = useSearchParams();
  const router = useRouter();
  const hotel = params.get('hotel') ?? '';
  const month = monthParam(params.get('month'), thisMonth());
  const [d, setD] = useState<InvoiceDraft | null | undefined>();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ error?: string; ok?: string }>({});

  const load = useCallback(async () => {
    const x = await invoicePreview(supabase(), hotel, month);
    if (x?.invoice_id) router.replace(`/invoices/${x.invoice_id}`); else setD(x);
  }, [hotel, month, router]);
  useEffect(() => { load().catch((e) => setMsg({ error: e.message })); }, [load]);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setMsg({});
    try { await fn(); await load(); } catch (e) { setMsg({ error: e instanceof Error ? e.message : String(e) }); }
    setBusy(false);
  };

  if (d === undefined) return msg.error ? <p className="error">{msg.error}</p> : <p className="muted">Loading</p>;
  if (d === null) return <p className="muted">Nobody worked at this hotel in {monthTitle(month)}. <Link href={`/invoices?month=${month}`}>Back to invoices</Link></p>;
  return (
    <>
      <div className="head no-print">
        <div>
          <p style={{ margin: 0 }}><Link href={`/invoices?month=${month}`}>Invoices</Link></p>
          <h1>{d.hotel_name}, {monthTitle(month)}</h1>
          <p>{d.staff} staff, {Number(d.hours).toLocaleString('en-US')} hours from attendance</p>
        </div>
        <div className="row">
          <Link className="btn plain" href={`/reports/hotel?hotel=${hotel}&month=${month}`}>Hours for each person</Link>
          <button className="btn primary" disabled={busy || d.problems.length > 0} onClick={async () => {
            if (!(await ask(`Issue this invoice for AED ${money(d.total_fils)}? After this it cannot be edited, only cancelled with a credit note.`, 'Issue the invoice'))) return;
            act(async () => {
              const r = await issueInvoices(supabase(), month, [hotel]);
              if (r.left[0]) throw new Error(r.left[0].problems.map((x) => INVOICE_PROBLEMS[x]).join(', '));
            });
          }}>Issue the invoice</button>
        </div>
      </div>
      <FormMessage error={msg.error} ok={msg.ok} />
      {d.problems.length > 0 && (
        <div className="card notice no-print"><span><b className="warn">Not ready: </b>{d.problems.map((x) => INVOICE_PROBLEMS[x] + (x === 'no_rate' ? ` for ${d.jobs_without_rate.join(', ')}` : '')).join('. ')}.</span></div>
      )}
      <InvoicePaper onRemove={(id) => act(() => removeInvoiceExtra(supabase(), id))}
        p={{ title: 'Draft', number: null, issued_on: null, supply_date: null, due_on: null, month, seller: d.seller, buyer: d.buyer, site: d.hotel_name, lines: d.lines,
          net_fils: d.net_fils, vat_bp: d.seller?.vat_bp ?? 500, vat_fils: d.vat_fils, total_fils: d.total_fils }} />
      <form className="card no-print" style={{ marginTop: 20 }} onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = formObject(form);
        act(async () => {
          const quantity = Number(f.quantity);
          if (!f.description?.trim() || !(quantity > 0)) throw new Error('Write what it is for and how many.');
          await addInvoiceExtra(supabase(), { hotel_id: hotel, period_month: month, description: f.description.trim(), quantity, rate_fils: aedToFils(f.price ?? '') });
          form.reset();
        });
      }}>
        <h2>Add something else</h2>
        <p className="muted">For example transport or uniforms. For a discount, write the price with a minus, like -500.</p>
        <div className="form" style={{ marginTop: 14 }}>
          <Field label="What for" name="description" placeholder="Transport, 26 trips" required />
          <Field label="How many" name="quantity" type="number" min="0.01" step="0.01" defaultValue="1" required />
          <Field label="Price for one (AED, before VAT)" name="price" inputMode="text" placeholder="250" required />
        </div>
        <button className="btn dark" type="submit" disabled={busy} style={{ marginTop: 14 }}>Add to the invoice</button>
      </form>
    </>
  );
}
