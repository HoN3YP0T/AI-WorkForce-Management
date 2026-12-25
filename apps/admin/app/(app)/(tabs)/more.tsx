import { strings } from '@workforce/i18n';
import { ListCard, ListRow, PushRow, Screen, SectionLabel, Title, UpdateCheck, useAuth, usePush, type IconName } from '@workforce/mobile';
import Constants from 'expo-constants';
import { router, type Href } from 'expo-router';
import { Fragment } from 'react';

const t = strings('en');

/** Payroll and settings, the same as on the website. Each screen shows only to the roles that may use it. */
export default function More() {
  const { profile, signOut } = useAuth();
  const role = profile?.role ?? 'employee';
  const push = usePush();
  type Item = { label: string; note: string; go: Href; roles: string[]; icon: IconName };
  const sections: { title: string; items: Item[] }[] = [
    { title: 'Plan the week', items: [
      { icon: 'flash-outline', label: 'Fill all empty places', note: 'The best free people, you check first', go: '/fill-all', roles: ['owner', 'operations'] },
      { icon: 'calendar-outline', label: 'Weekly schedule', note: 'Pick the days each hotel needs staff', go: '/schedule', roles: ['owner', 'operations'] },
      { icon: 'mail-open-outline', label: 'Read a hotel’s message', note: 'Paste it, and the people are ready', go: '/hotel-message', roles: ['owner', 'operations'] },
      { icon: 'people-outline', label: 'Staff a hotel', note: 'Set how many of each job, then pick people', go: '/staff-hotel', roles: ['owner', 'operations'] },
      { icon: 'copy-outline', label: 'Copy last week', note: 'Every hotel at once, as drafts', go: '/copy-week', roles: ['owner', 'operations'] },
    ] },
    { title: 'Run the day', items: [
      { icon: 'time-outline', label: 'Attendance and hours', note: 'Fix clock-ins, sign off everyone at once', go: '/attendance', roles: ['owner', 'hr', 'operations', 'accountant', 'supervisor'] },
      { icon: 'pulse-outline', label: 'Shift check', note: 'Who is in at every running shift', go: '/shift-check', roles: ['owner', 'hr', 'operations', 'supervisor'] },
      { icon: 'chatbubbles-outline', label: 'Message a group', note: 'All staff, jobs or hotels, and who has read it', go: '/message-group', roles: ['owner', 'hr', 'operations'] },
      { icon: 'megaphone-outline', label: 'Notice board', note: 'Post news for all staff', go: '/notices', roles: ['owner', 'hr', 'operations'] },
    ] },
    { title: 'Clients and money', items: [
      { icon: 'business-outline', label: 'Clients', note: 'Hotels, their posts and shift times', go: '/hotels', roles: ['owner', 'hr', 'operations', 'accountant'] },
      { icon: 'document-text-outline', label: 'Hotel month report', note: 'Hours, overtime, late and missed, as Excel', go: '/hotel-report', roles: ['owner', 'hr', 'operations', 'accountant', 'supervisor'] },
      { icon: 'cash-outline', label: 'Payroll', note: 'Check salaries and mark a month as paid', go: '/payroll', roles: ['owner', 'accountant'] },
    ] },
    { title: 'Office', items: [
      { icon: 'sparkles-outline', label: 'What is done for you', note: 'Asking, replacing, approving, planning', go: '/settings/automatic', roles: ['owner'] },
      { icon: 'document-attach-outline', label: 'New papers', note: 'Photos sent by staff, you confirm the date', go: '/papers', roles: ['owner', 'hr'] },
      { icon: 'document-text-outline', label: 'Papers to renew', note: 'What runs out in the next 30 days', go: '/expiring', roles: ['owner', 'hr', 'operations'] },
      { icon: 'mail-outline', label: 'Letter requests', note: 'Salary certificates, NOCs, experience letters', go: '/letters', roles: ['owner', 'hr'] },
      { icon: 'options-outline', label: 'Pay rules', note: 'Limits, overtime, leave and other rules', go: '/settings/pay', roles: ['owner', 'hr'] },
      { icon: 'moon-outline', label: 'Holidays and Ramadan', note: 'Public holidays and Ramadan dates', go: '/settings/calendar', roles: ['owner', 'hr'] },
      { icon: 'key-outline', label: 'Office logins', note: 'Invite office staff and set their role', go: '/settings/logins', roles: ['owner'] },
    ] },
  ];
  const mine = sections.map((x) => ({ ...x, items: x.items.filter((i) => i.roles.includes(role)) })).filter((x) => x.items.length > 0);
  return (
    <Screen>
      <Title sub={profile?.full_name}>More</Title>
      {mine.map((x) => (
        <Fragment key={x.title}>
          <SectionLabel>{x.title}</SectionLabel>
          <ListCard>
            {x.items.map((it, i) => <ListRow key={it.label} first={i === 0} icon={it.icon} label={it.label} note={it.note} onPress={() => router.push(it.go)} />)}
          </ListCard>
        </Fragment>
      ))}
      <ListCard>
        <PushRow first />
        <ListRow first={push === 'none' || push === 'unknown'} icon="log-out-outline" label={t.logOut} tone="warn" onPress={signOut} chevron={false} />
      </ListCard>
      <UpdateCheck apk="WorkforceOps" version={Constants.expoConfig?.version ?? ''} />
    </Screen>
  );
}
