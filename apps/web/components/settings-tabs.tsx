'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useProfile } from '@/components/session';

/** Settings pages. The owner sees all, the automatic part first; HR sees pay rules (read only) and holidays; everyone sees Look and dark mode. */
export function SettingsTabs() {
  const path = usePathname();
  const me = useProfile();
  const tabs = [
    { href: '/settings/automatic', label: 'Automatic', show: me.role === 'owner' },
    { href: '/settings/pay', label: 'Pay rules', show: me.role === 'owner' || me.role === 'hr' },
    { href: '/settings/calendar', label: 'Holidays and Ramadan', show: me.role === 'owner' || me.role === 'hr' },
    { href: '/settings/requests', label: 'Approvals and leave types', show: me.role === 'owner' },
    { href: '/settings/users', label: 'Logins and roles', show: me.role === 'owner' },
    { href: '/settings/look', label: 'Look and dark mode', show: true },
  ];
  return (
    <div className="tabs">
      {tabs.filter((t) => t.show).map((t) => (
        <Link key={t.href} href={t.href} className={path.startsWith(t.href) ? 'on' : ''}>{t.label}</Link>
      ))}
    </div>
  );
}
