'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { requestsCount } from '@workforce/api';
import { ROLE_LABELS, type Role } from '@workforce/validation';
import { ICON, Icon } from '@/components/icon';
import { NeedsPanel } from '@/components/needs-panel';
import { SessionGate, useProfile } from '@/components/session';
import { setTheme, useAppearance } from '@/lib/appearance';
import { supabase } from '@/lib/supabase';

const ALL: Role[] = ['owner', 'hr', 'operations', 'accountant', 'supervisor'];
const OFFICE: Role[] = ['owner', 'hr', 'operations', 'accountant'];

// Version 1 menu (Phases 1 to 4), in groups (the groups show in the Workspace look).
// Settings opens on "Look and dark mode" for roles that can't change pay rules.
type Item = { href: string; label: string; icon: string; roles: Role[]; match?: string };
const GROUPS: { name: string; items: Item[] }[] = [
  { name: 'Today', items: [
    { href: '/overview', label: 'Today', icon: ICON.today, roles: ALL },
    { href: '/attendance', label: 'Attendance', icon: ICON.clock, roles: ALL },
    { href: '/roster', label: 'Roster', icon: ICON.roster, roles: OFFICE },
  ] },
  { name: 'People', items: [
    { href: '/staff', label: 'Staff', icon: ICON.staff, roles: OFFICE },
    { href: '/requests', label: 'Requests', icon: ICON.inbox, roles: OFFICE },
    { href: '/documents', label: 'Documents', icon: ICON.doc, roles: ['owner', 'hr', 'operations'] },
  ] },
  { name: 'Money', items: [
    { href: '/payroll', label: 'Payroll', icon: ICON.pay, roles: ['owner', 'accountant'] },
    { href: '/invoices', label: 'Invoices', icon: ICON.invoice, roles: ['owner', 'accountant'] },
    { href: '/reports/hotel', label: 'Hotel report', icon: ICON.doc, roles: ALL, match: '/reports' },
  ] },
  { name: 'Setup', items: [
    { href: '/hotels', label: 'Hotels', icon: ICON.hotel, roles: OFFICE },
    { href: '/settings/pay', label: 'Settings', icon: ICON.set, roles: ['owner', 'hr'], match: '/settings' },
    { href: '/settings/look', label: 'Settings', icon: ICON.set, roles: ['operations', 'accountant', 'supervisor'], match: '/settings' },
    { href: '/history', label: 'Change history', icon: ICON.hist, roles: ['owner'] },
  ] },
];

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
}

function Shell({ children }: { children: React.ReactNode }) {
  const p = useProfile();
  const path = usePathname();
  const router = useRouter();
  const { look, dark } = useAppearance();
  const [waiting, setWaiting] = useState(0);
  const office = p.role !== 'supervisor' && p.role !== 'employee';
  useEffect(() => {
    if (!office) return;
    const get = () => requestsCount(supabase()).then((c) => setWaiting(c.total)).catch(() => {});
    get();
    const h = setInterval(get, 120_000);
    return () => clearInterval(h);
  }, [office, path]);
  // On a phone the menu is one scrolling row: keep the open page's name in view.
  const menu = useRef<HTMLElement>(null);
  useEffect(() => {
    const on = menu.current?.querySelector<HTMLElement>('a.on');
    if (menu.current && on) menu.current.scrollLeft = on.offsetLeft - (menu.current.clientWidth - on.offsetWidth) / 2;
  }, [path]);
  const isOn = (m: Item) => path.startsWith(m.match ?? '/' + m.href.split('/')[1]);
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand"><img className="mark" src="/workforce-ops-icon.svg" alt="" aria-hidden="true" />Workforce Ops</div>
        <nav aria-label="Menu" ref={menu}>
          {GROUPS.map((g) => {
            const items = g.items.filter((m) => m.roles.includes(p.role));
            if (!items.length) return null;
            return (
              <div className="navgroup" key={g.name}>
                <div className="navtitle">{g.name}</div>
                {items.map((m) => (
                  <Link key={m.href} href={m.href} className={isOn(m) ? 'on' : ''} aria-current={isOn(m) ? 'page' : undefined}>
                    <Icon d={m.icon} />
                    <span className="label">{m.label}</span>
                    {m.href === '/requests' && waiting > 0 && <span className="count" aria-label={`${waiting} waiting`}>{waiting}</span>}
                  </Link>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="who">
          <span className="av" aria-hidden="true">{initials(p.full_name)}</span>
          <span className="name"><b>{p.full_name}</b>{ROLE_LABELS[p.role]}</span>
          <button className="iconbtn" onClick={() => setTheme(dark ? 'light' : 'dark')} aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} title={dark ? 'Light mode' : 'Dark mode'}>
            <Icon d={dark ? ICON.sun : ICON.moon} />
          </button>
          <button className="iconbtn" onClick={() => supabase().auth.signOut().then(() => router.replace('/login'))} aria-label="Log out" title="Log out">
            <Icon d={ICON.out} />
          </button>
        </div>
      </aside>
      <main className="main">{children}</main>
      {look === 'workspace' && <NeedsPanel />}
    </div>
  );
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <SessionGate>
      <Shell>{children}</Shell>
    </SessionGate>
  );
}
