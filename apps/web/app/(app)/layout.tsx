'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { requestsCount } from '@workforce/api';
import { ROLE_LABELS, type Role } from '@workforce/validation';
import { AskHost } from '@/components/ask';
import { Find } from '@/components/find';
import { ICON, Icon } from '@/components/icon';
import { Mark } from '@/components/mark';
import { NeedsPanel } from '@/components/needs-panel';
import { initials } from '@/components/person';
import { SessionGate, useProfile } from '@/components/session';
import { setTheme, useAppearance } from '@/lib/appearance';
import { supabase } from '@/lib/supabase';

const ALL: Role[] = ['owner', 'hr', 'operations', 'accountant', 'supervisor'];
const OFFICE: Role[] = ['owner', 'hr', 'operations', 'accountant'];

// The everyday work comes first; what is used now and then is under More.
// Settings opens on "Look and colours" for roles that can't change pay rules.
type Item = { href: string; label: string; icon: string; roles: Role[]; match?: string };
const DAILY: Item[] = [
  { href: '/send', label: 'Send staff', icon: ICON.send, roles: ['owner', 'operations'] },
  { href: '/overview', label: 'Today', icon: ICON.today, roles: ALL },
  { href: '/roster/schedule', label: 'Weekly schedule', icon: ICON.week, roles: OFFICE, match: '/roster/schedule' },
  { href: '/attendance', label: 'Attendance', icon: ICON.clock, roles: ALL },
  { href: '/staff', label: 'Staff', icon: ICON.staff, roles: OFFICE },
  { href: '/requests', label: 'Requests', icon: ICON.inbox, roles: OFFICE },
  { href: '/hotels', label: 'Hotels', icon: ICON.hotel, roles: OFFICE },
  { href: '/payroll', label: 'Payroll', icon: ICON.pay, roles: ['owner', 'accountant'] },
];
const REST: Item[] = [
  { href: '/roster', label: 'Roster', icon: ICON.roster, roles: OFFICE },
  { href: '/documents', label: 'Documents', icon: ICON.doc, roles: ['owner', 'hr', 'operations'] },
  { href: '/invoices', label: 'Invoices', icon: ICON.invoice, roles: ['owner', 'accountant'] },
  { href: '/reports/hotel', label: 'Hotel report', icon: ICON.doc, roles: ALL, match: '/reports' },
  { href: '/settings/pay', label: 'Settings', icon: ICON.set, roles: ['owner', 'hr'], match: '/settings' },
  { href: '/settings/look', label: 'Settings', icon: ICON.set, roles: ['operations', 'accountant', 'supervisor'], match: '/settings' },
  { href: '/history', label: 'Change history', icon: ICON.hist, roles: ['owner'] },
];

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
  // The longest address that fits, so a page with its own menu line does not light up two of them.
  const root = (m: Item) => m.match ?? '/' + m.href.split('/')[1];
  const now = [...DAILY, ...REST].map(root).filter((r) => path.startsWith(r)).sort((a, b) => b.length - a.length)[0];
  const isOn = (m: Item) => root(m) === now;
  const [more, setMore] = useState(false);
  const daily = DAILY.filter((m) => m.roles.includes(p.role)), rest = REST.filter((m) => m.roles.includes(p.role));
  // A short menu needs no More, and the open page is always in view.
  const open = more || rest.some(isOn) || daily.length + rest.length < 7;
  const line = (m: Item) => (
    <Link key={m.href} href={m.href} className={isOn(m) ? 'on' : ''} aria-current={isOn(m) ? 'page' : undefined}>
      <Icon d={m.icon} />
      <span className="label">{m.label}</span>
      {m.href === '/requests' && waiting > 0 && <span className="count" aria-label={`${waiting} waiting`}>{waiting}</span>}
    </Link>
  );
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand"><Mark className="mark" />Workforce Ops</div>
        {office && <Find role={p.role} />}
        <nav aria-label="Menu" ref={menu}>
          <div className="navgroup">{daily.map(line)}</div>
          <div className="navgroup">
            {!open && <button type="button" className="navmore" aria-expanded={false} onClick={() => setMore(true)}><Icon d={ICON.more} /><span className="label">More</span></button>}
            {open && rest.map(line)}
          </div>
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
      <AskHost />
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
