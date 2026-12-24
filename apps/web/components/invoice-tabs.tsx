'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const TABS = [
  { href: '/invoices', label: 'Invoices' },
  { href: '/invoices/rates', label: 'Rates' },
  { href: '/invoices/clients', label: 'Client details' },
  { href: '/invoices/company', label: 'Your company' },
];

export function InvoiceTabs() {
  const path = usePathname();
  return (
    <div className="tabs no-print">
      {TABS.map((t) => <Link key={t.href} href={t.href} className={path === t.href ? 'on' : ''}>{t.label}</Link>)}
    </div>
  );
}
