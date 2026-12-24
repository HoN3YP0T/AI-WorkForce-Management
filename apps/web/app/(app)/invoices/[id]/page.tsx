'use client';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { creditInvoice, getInvoice, setInvoicesPaid, type InvoiceFull } from '@workforce/api';
import { dubaiToday, formatDate } from '@workforce/validation';
import { ask } from '@/components/ask';
import { InvoicePaper, money } from '@/components/invoice-paper';
import { Field, FormMessage, formObject } from '@/components/ui';
import { monthTitle } from '@/lib/months';
import { supabase } from '@/lib/supabase';

/** An issued invoice or credit note: print it, mark it as paid, or cancel it with a credit note. */
export default function InvoicePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [inv, setInv] = useState<InvoiceFull | null | undefined>();
  const [open, setOpen] = useState<'paid' | 'cancel' | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ error?: string; ok?: string }>({});
  const load = useCallback(() => getInvoice(supabase(), id).then(setInv), [id]);
  useEffect(() => { load().catch((e) => setMsg({ error: e.message })); }, [load]);
  // The browser names the PDF after the page title.
  useEffect(() => {
    if (!inv) return;
    const old = document.title;
    document.title = `${inv.number} ${inv.buyer.site ?? ''}`.trim();
    return () => { document.title = old; };
  }, [inv]);
  const act = async (fn: () => Promise<string | null>) => {
    setBusy(true); setMsg({});
    try { const ok = await fn(); if (ok) { setMsg({ ok }); setOpen(null); await load(); } } catch (e) { setMsg({ error: e instanceof Error ? e.message : String(e) }); }
    setBusy(false);
  };

  if (inv === undefined) return msg.error ? <p className="error">{msg.error}</p> : <p className="muted">Loading</p>;
  if (inv === null) return <p className="muted">Invoice not found, or you cannot see it.</p>;
  const credit = inv.doc_type === 'credit_note';
  const late = inv.status === 'issued' && !credit && inv.due_on < dubaiToday();
  return (
    <>
      <div className="head no-print">
        <div>
          <p style={{ margin: 0 }}><Link href={`/invoices?month=${inv.period_month}`}>Invoices</Link></p>
          <h1>{inv.number}</h1>
          <p>{inv.buyer.site}, {monthTitle(inv.period_month)}. {credit ? 'Credit note' : inv.status === 'paid' ? `Paid on ${formatDate(inv.paid_on!)}${inv.paid_note ? `, ${inv.paid_note}` : ''}`
            : inv.status === 'credited' ? 'Cancelled' : late ? <span className="warn">Overdue since {formatDate(inv.due_on)}</span> : `Waiting for payment, due ${formatDate(inv.due_on)}`}</p>
        </div>
        <div className="row">
          <button className="btn plain" onClick={() => window.print()}>Print or save as PDF</button>
          {!credit && inv.status === 'issued' && <>
            <button className="btn quiet" onClick={() => setOpen(open === 'cancel' ? null : 'cancel')}>Cancel invoice</button>
            <button className="btn primary" onClick={() => setOpen(open === 'paid' ? null : 'paid')}>Mark as paid</button>
          </>}
          {inv.status === 'paid' && <button className="btn quiet" disabled={busy} onClick={async () => {
            if (await ask('Undo the payment? The invoice goes back to waiting for payment.', 'Undo payment')) act(async () => { await setInvoicesPaid(supabase(), [inv.id], null); return 'Payment undone.'; });
          }}>Undo payment</button>}
        </div>
      </div>
      <FormMessage error={msg.error} ok={msg.ok} />
      {inv.credited_by && <p className="no-print">Cancelled by credit note <Link href={`/invoices/${inv.credited_by.id}`}>{inv.credited_by.number}</Link>.</p>}
      {open === 'paid' && (
        <form className="card no-print" style={{ marginBottom: 20 }} onSubmit={(e) => {
          e.preventDefault();
          const f = formObject(e.currentTarget);
          act(async () => { await setInvoicesPaid(supabase(), [inv.id], f.paid_on || dubaiToday(), f.note); return 'Marked as paid.'; });
        }}>
          <div className="form">
            <Field label="Paid on" name="paid_on" type="date" defaultValue={dubaiToday()} min={inv.issued_on} max={dubaiToday()} required />
            <Field label="Note (optional)" name="note" placeholder="Bank transfer, reference 4471" />
          </div>
          <button className="btn dark" type="submit" disabled={busy} style={{ marginTop: 14 }}>Mark AED {money(inv.total_fils)} as paid</button>
        </form>
      )}
      {open === 'cancel' && (
        <form className="card no-print" style={{ marginBottom: 20 }} onSubmit={(e) => {
          e.preventDefault();
          const f = formObject(e.currentTarget);
          act(async () => { const c = await creditInvoice(supabase(), inv.id, f.reason ?? ''); router.push(`/invoices/${c}`); return null; });
        }}>
          <p>This makes a credit note for the whole invoice. After that you can correct the rates or extras and issue the month again.</p>
          <div className="form"><Field label="Why is it cancelled" name="reason" placeholder="Wrong rate for housekeeping" minLength={3} required /></div>
          <button className="btn dark" type="submit" disabled={busy} style={{ marginTop: 14 }}>Make the credit note</button>
        </form>
      )}
      <InvoicePaper p={{
        title: credit ? 'Tax Credit Note' : inv.seller.trn ? 'Tax Invoice' : 'Invoice', number: inv.number, issued_on: inv.issued_on, supply_date: inv.supply_date, due_on: credit ? null : inv.due_on,
        month: inv.period_month, seller: inv.seller, buyer: inv.buyer, site: inv.buyer.site ?? inv.buyer.legal_name, lines: inv.lines, net_fils: inv.net_fils, vat_bp: inv.vat_bp,
        vat_fils: inv.vat_fils, total_fils: inv.total_fils,
        note: inv.credits ? `Cancels invoice ${inv.credits.number} of ${formatDate(inv.credits.issued_on)}. Reason: ${inv.reason}.` : null,
      }} />
    </>
  );
}
