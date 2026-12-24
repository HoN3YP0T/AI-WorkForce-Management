'use client';
import { INVOICE_UNITS, type InvoiceBuyer, type InvoiceLine, type InvoiceSeller } from '@workforce/api';
import { formatDate } from '@workforce/validation';
import { monthTitle } from '@/lib/months';

/** Invoices always show two decimals. */
export const money = (fils: number) => `${fils < 0 ? '−' : ''}${(Math.abs(fils) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const qty = (n: number) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
const iban = (s: string) => s.replace(/(.{4})/g, '$1 ').trim();

export type Paper = {
  title: string; number: string | null; issued_on: string | null; supply_date: string | null; due_on: string | null; month: string;
  seller: InvoiceSeller | null; buyer: InvoiceBuyer | null; site: string; lines: InvoiceLine[];
  net_fils: number; vat_bp: number; vat_fils: number; total_fils: number;
  note?: string | null;
};

/** The invoice as the hotel gets it: on screen, on paper and as a PDF. */
export function InvoicePaper({ p, onRemove }: { p: Paper; onRemove?: (extraId: string) => void }) {
  const s = p.seller;
  const b = p.buyer;
  return (
    <article className="card invoice">
      <header>
        <div>
          <b className="from">{s?.legal_name ?? 'Your company'}</b>
          {s && <p>{s.address}, {s.city}, UAE{s.phone && <><br />{s.phone}</>}{s.email && <><br />{s.email}</>}{s.trn && <><br />TRN {s.trn}</>}{s.licence_no && <><br />Licence {s.licence_no}</>}</p>}
        </div>
        <div className="right">
          <h2>{p.title}</h2>
          <dl>
            <dt>Number</dt><dd>{p.number ?? 'Given when issued'}</dd>
            {p.issued_on && <><dt>Date</dt><dd>{formatDate(p.issued_on)}</dd></>}
            {p.supply_date && <><dt>Supplied up to</dt><dd>{formatDate(p.supply_date)}</dd></>}
            {p.due_on && <><dt>Pay by</dt><dd>{formatDate(p.due_on)}</dd></>}
            {b?.po_number && <><dt>Your order no</dt><dd>{b.po_number}</dd></>}
          </dl>
        </div>
      </header>
      <section>
        <span className="muted">Bill to</span>
        <b>{b?.legal_name ?? 'No client details yet'}</b>
        {b && <p>{b.address}, {b.city}, UAE{b.trn && <><br />TRN {b.trn}</>}</p>}
      </section>
      <p>Staff supplied to {p.site}, {monthTitle(p.month)}.</p>
      {p.note && <p>{p.note}</p>}
      <div className="scroll">
        <table className="list tight">
          <thead><tr><th>Description</th><th className="num">Quantity</th><th className="num">Rate (AED)</th><th className="num">VAT</th><th className="num">Amount (AED)</th></tr></thead>
          <tbody>
            {p.lines.map((l) => (
              <tr key={l.sort}>
                <td>{l.description}{l.extra_id && onRemove && <> <button className="linklike no-print" onClick={() => onRemove(l.extra_id!)}>Remove</button></>}</td>
                <td className="num">{qty(l.quantity)} {INVOICE_UNITS[l.unit]}</td>
                <td className="num">{money(l.rate_fils)}</td>
                <td className="num">{p.vat_bp / 100}%</td>
                <td className="num">{money(l.net_fils)}</td>
              </tr>
            ))}
            {p.lines.length === 0 && <tr><td colSpan={5} className="muted">Nothing to invoice yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <table className="sums">
        <tbody>
          <tr><td>Total before VAT</td><td>{money(p.net_fils)}</td></tr>
          <tr><td>VAT {p.vat_bp / 100}%</td><td>{money(p.vat_fils)}</td></tr>
          <tr className="total"><td>Total (AED)</td><td>{money(p.total_fils)}</td></tr>
        </tbody>
      </table>
      {s?.iban && !p.note && <footer>Pay to {s.legal_name}{s.bank_name && `, ${s.bank_name}`}, IBAN {iban(s.iban)}.{p.number && <> Please write <b>{p.number}</b> on the payment.</>}</footer>}
    </article>
  );
}
