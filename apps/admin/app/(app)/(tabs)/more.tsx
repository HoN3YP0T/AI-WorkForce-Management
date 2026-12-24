import { strings } from '@workforce/i18n';
import { ListCard, ListRow, Screen, Title, UpdateCheck, useAuth, type IconName } from '@workforce/mobile';
import Constants from 'expo-constants';
import { router, type Href } from 'expo-router';

const t = strings('en');

/** Payroll and settings, the same as on the website. Each screen shows only to the roles that may use it. */
export default function More() {
  const { profile, signOut } = useAuth();
  const role = profile?.role ?? 'employee';
  const items: { label: string; note: string; go: Href; roles: string[]; icon: IconName }[] = [
    { icon: 'flash-outline', label: 'Staff a hotel', note: 'Set how many of each job, then pick people', go: '/staff-hotel', roles: ['owner', 'operations'] },
    { icon: 'copy-outline', label: 'Copy last week', note: 'Every hotel at once, as drafts', go: '/copy-week', roles: ['owner', 'operations'] },
    { icon: 'chatbubbles-outline', label: 'Message a group', note: 'All staff, a job, or a hotel this week', go: '/message-group', roles: ['owner', 'hr', 'operations'] },
    { icon: 'document-text-outline', label: 'Hotel month report', note: 'Hours, overtime, late and missed, as Excel', go: '/hotel-report', roles: ['owner', 'hr', 'operations', 'accountant', 'supervisor'] },
    { icon: 'cash-outline', label: 'Payroll', note: 'Check salaries and mark a month as paid', go: '/payroll', roles: ['owner', 'accountant'] },
    { icon: 'options-outline', label: 'Pay rules', note: 'Limits, overtime, leave and other rules', go: '/settings/pay', roles: ['owner', 'hr'] },
    { icon: 'moon-outline', label: 'Holidays and Ramadan', note: 'Public holidays and Ramadan dates', go: '/settings/calendar', roles: ['owner', 'hr'] },
    { icon: 'megaphone-outline', label: 'Notice board', note: 'Post news for all staff', go: '/notices', roles: ['owner', 'hr', 'operations'] },
    { icon: 'mail-outline', label: 'Letter requests', note: 'Salary certificates, NOCs, experience letters', go: '/letters', roles: ['owner', 'hr'] },
    { icon: 'key-outline', label: 'Office logins', note: 'Invite office staff and set their role', go: '/settings/logins', roles: ['owner'] },
  ];
  const mine = items.filter((i) => i.roles.includes(role));
  return (
    <Screen>
      <Title sub={profile?.full_name}>More</Title>
      {mine.length > 0 && (
        <ListCard>
          {mine.map((it, i) => (
            <ListRow key={it.label} first={i === 0} icon={it.icon} label={it.label} note={it.note} onPress={() => router.push(it.go)} />
          ))}
        </ListCard>
      )}
      <ListCard>
        <ListRow first icon="log-out-outline" label={t.logOut} tone="warn" onPress={signOut} chevron={false} />
      </ListCard>
      <UpdateCheck apk="WorkforceOps" version={Constants.expoConfig?.version ?? ''} />
    </Screen>
  );
}
