'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import {
  INVOICE_PROBLEMS, invoiceBoard, issueInvoices, setInvoicesPaid, unpaidInvoices,
  type Invoice, type InvoiceBoardRow, type InvoiceProblem,
} from '@workforce/api';
import { dubaiToday, formatDate } from '@workforce/validation';
import { ask } from '@/components/ask';
import { InvoiceTabs } from '@/components/invoice-tabs';
import { money } from '@/components/invoice-paper';
import { can, useProfile } from '@/components/session';
import { FormMessage } from '@/components/ui';
import { monthParam, monthTitle, shiftMonth, thisMonth } from '@/lib/months';
import { supabase } from '@/lib/supabase';

type View = 'ready' | 'missing' | 'issued' | 'unpaid';
const aed = (fils: number) => `AED ${Math.round(fils / 100).toLocaleString('en-US')}`;
const Money = ({ fils }: { fils: number }) => <><small>AED</small> {Math.round(fils / 100).toLocaleString('en-US')}</>;
const sum = (rows: { total_fils: number }[]) => rows.reduce((a, r) => a + r.total_fils, 0);
// Where the office fixes each problem.
const FIX: Partial<Record<InvoiceProblem, { href: string; label: string }>> = {
  no_company: { href: '/invoices/company', label: 'Add your company' },
  no_client: { href: '/invoices/clients', label: 'Add client details' },
  no_rate: { href: '/invoices/rates', label: 'Set rates' },
  not_signed_off: { href: '/attendance', label: 'Sign off attendance' },
};

export default function InvoicesPage() {
  const p = useProfile();
  if (!can(p, 'owner', 'accountant')) return <p className="muted">Only the owner and the accountant can see invoices.</p>;
  return <Suspense><Board /></Suspense>;
}

/** Every hotel's invoice for a month: issue all that are ready, see what the others need, and who still owes money. */
function Board() {
  const router = useRouter();
  const month = monthParam(useSearchParams().get('month'), shiftMonth(thisMonth(), -1));
  const [rows, setRows] = useState<InvoiceBoardRow[] | null>(null);
  const [unpaid, setUnpaid] = useState<Invoice[]>([]);
  const [show, setShow] = useState<View | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ error?: string; ok?: string }>({});
  const today = dubaiToday();

  const load = useCallback(async () => {
    try {
      const [b, u] = await Promise.all([invoiceBoard(supabase(), month), unpaidInvoices(supabase())]);
      setRows(b); setUnpaid(u);
    } catch (e) { setMsg({ error: e instanceof Error ? e.message : String(e) }); }
  }, [month]);
  useEffect(() => { setRows(null); setShow(null); setPicked(new Set()); load(); }, [load]);

  const go = (m: string) => { setMsg({}); router.push(`/invoices?month=${m}`, { scroll: false }); };
  const act = async (fn: () => Promise<string>) => {
    setBusy(true); setMsg({});
    // Show the answer only together with the new lists, never next to the old ones.
    let done: { error?: string; ok?: string };
    try { done = { ok: await fn() }; setPicked(new Set()); } catch (e) { done = { error: e instanceof Error ? e.message : String(e) }; }
    await load(); setMsg(done); setBusy(false);
  };

  const all = rows ?? [];
  const issued = all.filter((r) => r.invoice_id);
  const ready = all.filter((r) => !r.invoice_id && r.problems.length === 0);
  const missing = all.filter((r) => !r.invoice_id && r.problems.length > 0);
  const paid = issued.filter((r) => r.status === 'paid');
  const late = unpaid.filter((i) => i.due_on < today);
  const view: View = show ?? (ready.length ? 'ready' : missing.length ? 'missing' : 'issued');
  // One line for each kind of problem, with one place to fix it, instead of the same words on every hotel.
  const kinds = (Object.keys(INVOICE_PROBLEMS) as InvoiceProblem[]).map((k) => ({ k, n: missing.filter((r) => r.problems.includes(k)).length })).filter((x) => x.n > 0);

  const issue = async () => {
    if (!(await ask(`Issue ${ready.length} ${ready.length === 1 ? 'invoice' : 'invoices'} for ${monthTitle(month)}, ${aed(sum(ready))} with VAT? An issued invoice cannot be edited, only cancelled with a credit note.`, 'Issue invoices'))) return;
    act(async () => {
      const r = await issueInvoices(supabase(), month, ready.map((x) => x.hotel_id));
      setShow('issued');
      return `Issued ${r.done} ${r.done === 1 ? 'invoice' : 'invoices'}, ${aed(r.total_fils)} with VAT.${r.left.length ? ` Not issued: ${r.left.map((x) => x.hotel).join(', ')}.` : ''}`;
    });
  };
  const markPaid = async () => {
    const list = unpaid.filter((i) => picked.has(i.id));
    if (!(await ask(`Mark ${list.length} ${list.length === 1 ? 'invoice' : 'invoices'}, ${aed(sum(list))}, as paid today?`, 'Mark as paid'))) return;
    act(async () => `Marked ${await setInvoicesPaid(supabase(), list.map((i) => i.id), today)} as paid.`);
  };
  const toggle = (id: string) => setPicked((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <>
      <div className="head">
        <div>
          <h1>Invoices</h1>
          <p className="monthnav">
            <button className="btn quiet" aria-label="Month before" onClick={() => go(shiftMonth(month, -1))}>‹</button>
            {monthTitle(month)}
            <button className="btn quiet" aria-label="Next month" onClick={() => go(shiftMonth(month, 1))}>›</button>
          </p>
        </div>
        {ready.length > 0 && <button className="btn primary" disabled={busy} onClick={issue}>{busy ? 'Working…' : `Issue ${ready.length} ${ready.length === 1 ? 'invoice' : 'invoices'}`}</button>}
      </div>
      <InvoiceTabs />
      <FormMessage error={msg.error} ok={msg.ok} />
      {!rows ? !msg.error && <p className="muted">Loading</p> : (
        <>
          <div className="stats4 cash">
            <div className="stat dark"><div className="label">{monthTitle(month)}, with VAT</div><div className="big"><Money fils={sum(all)} /></div><div className="sub">{all.length} hotels, {Math.round(all.reduce((a, r) => a + Number(r.hours), 0)).toLocaleString('en-US')} hours</div></div>
            <div className="stat violet"><div className="label">Issued this month</div><div className="big">{issued.length} <small>of {all.length}</small></div><div className="sub">{paid.length} paid</div></div>
            <div className="stat"><div className="label">Hotels owe you</div><div className="big"><Money fils={sum(unpaid)} /></div><div className="sub">{unpaid.length} unpaid, all months</div></div>
            <div className={`stat ${late.length ? 'bad' : 'good'}`}><div className="label">Overdue</div><div className="big"><Money fils={sum(late)} /></div><div className="sub">{late.length === 1 ? '1 invoice' : `${late.length} invoices`}</div></div>
          </div>
          <div className="pickrow" style={{ marginBottom: 16 }}>
            <button className={view === 'ready' ? 'on' : ''} onClick={() => setShow('ready')}>Ready ({ready.length})</button>
            <button className={view === 'missing' ? 'on' : ''} onClick={() => setShow('missing')}>Something missing ({missing.length})</button>
            <button className={view === 'issued' ? 'on' : ''} onClick={() => setShow('issued')}>Issued ({issued.length})</button>
            <button className={view === 'unpaid' ? 'on' : ''} onClick={() => setShow('unpaid')}>Unpaid, all months ({unpaid.length})</button>
          </div>
          {view === 'missing' && kinds.map(({ k, n }) => (
            <div className="card notice" key={k} style={{ marginBottom: 12, padding: '14px 24px' }}>
              <span><b className="warn">{INVOICE_PROBLEMS[k]}</b> {n === 1 ? 'for 1 hotel' : `for ${n} hotels`}{k === 'no_rate' && `: ${[...new Set(missing.flatMap((r) => r.jobs_without_rate))].join(', ')}`}</span>
              {FIX[k] && <Link className="btn quiet" href={FIX[k]!.href}>{FIX[k]!.label}</Link>}
            </div>
          ))}
          {view !== 'unpaid' ? (
            <div className="card table-card scroll">
              <table className="list tight">
                <thead><tr><th>Hotel</th><th className="num">Staff</th><th className="num">Hours</th><th className="num">Before VAT</th><th className="num">With VAT</th><th>{view === 'issued' ? 'Invoice' : 'Status'}</th></tr></thead>
                <tbody>
                  {(view === 'ready' ? ready : view === 'missing' ? missing : issued).map((r) => (
                    <tr key={r.hotel_id}>
                      <td><Link href={r.invoice_id ? `/invoices/${r.invoice_id}` : `/invoices/draft?hotel=${r.hotel_id}&month=${month}`}>{r.hotel_name}</Link></td>
                      <td className="num">{r.staff}</td>
                      <td className="num">{Number(r.hours).toLocaleString('en-US')}</td>
                      <td className="num">{money(r.net_fils)}</td>
                      <td className="num"><b>{money(r.total_fils)}</b></td>
                      <td>{r.invoice_id ? <>{r.number} <StatusBadge status={r.status!} due={r.due_on!} today={today} /></>
                        : r.problems.length ? <span className="muted">{r.problems.map((x) => INVOICE_PROBLEMS[x]).join(', ')}</span> : <span className="badge good">Ready</span>}</td>
                    </tr>
                  ))}
                  {(view === 'ready' ? ready : view === 'missing' ? missing : issued).length === 0 && <tr><td colSpan={6} className="muted">{all.length === 0 ? 'Nobody worked in this month.' : 'Nothing here.'}</td></tr>}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="card table-card">
              {picked.size > 0 && <div className="cardhead"><b>{picked.size} picked, {aed(sum(unpaid.filter((i) => picked.has(i.id))))}</b><button className="btn primary" disabled={busy} onClick={markPaid}>Mark as paid</button></div>}
              <div className="scroll">
                <table className="list tight">
                  <thead><tr><th style={{ width: 40 }} /><th>Invoice</th><th>Hotel</th><th>Month</th><th>Pay by</th><th className="num">With VAT</th><th>Status</th></tr></thead>
                  <tbody>
                    {unpaid.map((i) => (
                      <tr key={i.id}>
                        <td><input type="checkbox" aria-label={`Pick ${i.number}`} checked={picked.has(i.id)} onChange={() => toggle(i.id)} /></td>
                        <td><Link href={`/invoices/${i.id}`}>{i.number}</Link></td>
                        <td>{i.buyer.site}</td><td>{monthTitle(i.period_month)}</td><td>{formatDate(i.due_on)}</td>
                        <td className="num"><b>{money(i.total_fils)}</b></td>
                        <td><StatusBadge status={i.status} due={i.due_on} today={today} /></td>
                      </tr>
                    ))}
                    {unpaid.length === 0 && <tr><td colSpan={7} className="muted">Every invoice is paid.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}

function StatusBadge({ status, due, today }: { status: 'issued' | 'paid' | 'credited'; due: string; today: string }) {
  if (status === 'paid') return <span className="badge good">Paid</span>;
  if (status === 'credited') return <span className="badge">Cancelled</span>;
  return due < today ? <span className="badge bad">Overdue</span> : <span className="badge">Waiting for payment</span>;
}
