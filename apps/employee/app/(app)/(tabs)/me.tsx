import Constants from 'expo-constants';
import { listNotifications, owedSummary, payslipsFor } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Avatar, DarkTop, IconButton, ListCard, ListRow, PushRow, SectionLabel, T, UpdateCheck, fontHead, supabase, type IconName, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { formatAed } from '@workforce/validation';
import { router, useFocusEffect, useIsFocused, type Href } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, View } from 'react-native';

const t = strings('en');

type Item = { label: string; note?: string; go: Href; dot?: boolean; icon: IconName; value?: string; warn?: boolean };

/** Me: everything about me that is not today's work, so Home stays short. */
export default function Me() {
  const { profile, signOut } = useAuth();
  const focused = useIsFocused();
  const [owed, setOwed] = useState<number | null>(null);
  const [unread, setUnread] = useState(0);
  const [newSlips, setNewSlips] = useState(0);

  useFocusEffect(useCallback(() => {
    const db = supabase();
    owedSummary(db).then((o) => setOwed(o.owed_fils)).catch(() => setOwed(null));
    listNotifications(db, 30).then((n) => setUnread(n.filter((x) => !x.read_at).length)).catch(() => setUnread(0));
    payslipsFor(db).then((p) => setNewSlips(p.filter((x) => !x.seen_at).length)).catch(() => setNewSlips(0));
  }, []));

  const sections: { title: string; items: Item[] }[] = [
    { title: 'My work', items: [
      { icon: 'time-outline', label: 'My hours', note: 'Hours, overtime and clock-ins this month', go: '/hours' },
      { icon: 'calendar-outline', label: 'Duty calendar', note: 'The whole month at a glance', go: '/calendar' },
      { icon: 'airplane-outline', label: t.leave, note: 'Ask for days off and see your requests', go: '/leave' },
      { icon: 'pie-chart-outline', label: 'Leave balance', note: 'Days left and public holidays', go: '/balance' },
      { icon: 'ribbon-outline', label: 'My record', note: 'Thank-you notes, warnings and fines', go: '/record' },
    ] },
    { title: 'Money', items: [
      { icon: 'document-text-outline', label: t.oldPayslips, value: newSlips ? `${newSlips} new` : undefined, go: '/payslips', dot: newSlips > 0 },
      { icon: 'card-outline', label: t.youOweCompany, value: owed && owed > 0 ? `AED ${formatAed(owed)}` : undefined, warn: !!owed && owed > 0, go: '/owe' },
      { icon: 'gift-outline', label: 'End-of-service gratuity', note: 'What you have earned so far', go: '/gratuity' },
    ] },
    { title: 'Papers', items: [
      { icon: 'qr-code-outline', label: 'My staff ID', note: 'Show it to hotel security', go: '/my-id' },
      { icon: 'person-outline', label: t.myDetails, note: 'Phone, address, bank', go: '/details' },
      { icon: 'id-card-outline', label: t.myDocuments, note: 'Visa, Emirates ID, and sending a new one', go: '/documents' },
      { icon: 'mail-outline', label: 'Letters', note: 'Salary certificate, NOC, experience letter', go: '/letters' },
      { icon: 'list-outline', label: t.allMyRequests, note: 'Leave, advances, swaps, time fixes', go: '/requests' },
    ] },
    { title: 'Company', items: [
      { icon: 'megaphone-outline', label: 'Notice board', note: 'News from the office', go: '/notices' },
      { icon: 'bed-outline', label: 'Housing and transport', note: 'Your room and bus pickup', go: '/housing' },
      { icon: 'chatbubbles-outline', label: t.helpAndMessages, note: 'Message the office, report to the owner, emergency', go: '/help' },
      { icon: 'notifications-outline', label: t.notifications, value: unread ? `${unread} new` : undefined, go: '/notifications', dot: unread > 0 },
    ] },
  ];

  const name = profile?.full_name ?? t.me;
  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={{ paddingBottom: 32 }}>
      <DarkTop focused={focused} style={{ marginBottom: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
          <Avatar name={name} size={64} />
          <View style={{ flex: 1 }}>
            <T style={{ fontFamily: fontHead, fontSize: 24, color: '#FFFFFF' }}>{name}</T>
            <T style={{ color: colors.heroText, fontSize: 15, marginTop: 2 }}>Your work, pay and papers</T>
          </View>
          <IconButton dark icon="qr-code-outline" label="My staff ID" onPress={() => router.push('/my-id')} />
        </View>
      </DarkTop>
      <View style={{ paddingHorizontal: 20 }}>
      {sections.map((sec, k) => (
        <View key={sec.title}>
          <SectionLabel>{sec.title}</SectionLabel>
          <ListCard delay={k * 60}>
            {sec.items.map((it, i) => (
              <ListRow key={it.label} first={i === 0} icon={it.icon} label={it.label} note={it.note} value={it.value}
                tone={it.warn ? 'warn' : undefined} onPress={() => router.push(it.go)} />
            ))}
            {sec.title === 'Company' ? <PushRow /> : null}
          </ListCard>
        </View>
      ))}
      <ListCard>
        <ListRow first icon="log-out-outline" label={t.logOut} tone="warn" onPress={signOut} chevron={false} />
      </ListCard>
      <UpdateCheck apk="MyWorkforce" version={Constants.expoConfig?.version ?? ''} />
      </View>
    </ScrollView>
  );
}
