import { bulkStaffChange, listJobRoles, type BulkChange, type JobRole } from '@workforce/api';
import { Button, Input, ListCard, ListRow, Message, Screen, T, Title, fontSemi, supabase, useAuth, type IconName } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { dubaiToday } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

type Action = 'message' | 'job_role' | 'pay_rise' | 'mark_left';
const firstOfNextMonth = () => {
  const [y, m] = dubaiToday().split('-').map(Number);
  return m === 12 ? `${y! + 1}-01-01` : `${y}-${String(m! + 1).padStart(2, '0')}-01`;
};

/** Change many staff at once: their job, a pay rise, or mark them as left. Or message them. */
export default function PeopleBulk() {
  const { ids: idsParam } = useLocalSearchParams<{ ids: string }>();
  const ids = (idsParam ?? '').split(',').filter(Boolean);
  const { profile } = useAuth();
  const role = profile?.role ?? '';
  const [action, setAction] = useState<Action | null>(null);
  const [jobs, setJobs] = useState<JobRole[]>([]);
  const [jobId, setJobId] = useState<string | null>(null);
  const [from, setFrom] = useState(firstOfNextMonth());
  const [percent, setPercent] = useState('');
  const [amount, setAmount] = useState('');
  const [leftOn, setLeftOn] = useState(dubaiToday());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ done: number; failed: { name: string; reason: string }[] } | null>(null);

  useEffect(() => { listJobRoles(supabase()).then(setJobs).catch(() => {}); }, []);

  const options: { key: Action; label: string; note: string; icon: IconName; roles: string[] }[] = [
    { key: 'message', label: 'Send them a message', note: 'Shows in their MyWorkforce', icon: 'chatbubbles-outline', roles: ['owner', 'hr', 'operations'] },
    { key: 'job_role', label: 'Change their job', note: 'For example Waiter to Steward', icon: 'swap-horizontal-outline', roles: ['owner', 'hr'] },
    { key: 'pay_rise', label: 'Give a pay rise', note: 'By a percent or a fixed amount', icon: 'trending-up-outline', roles: ['owner', 'hr', 'accountant'] },
    { key: 'mark_left', label: 'Mark as left', note: 'Their later duties are cancelled', icon: 'exit-outline', roles: ['owner', 'hr'] },
  ];

  const run = async (change: BulkChange) => {
    setBusy(true);
    setError(null);
    try { setResult(await bulkStaffChange(supabase(), ids, change)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const valid = /^\d{4}-\d{2}-\d{2}$/;

  return (
    <Screen>
      <Title sub={`${ids.length} staff picked`}>Change many</Title>
      {result ? (
        <View style={{ gap: 12 }}>
          <Message ok={`Done for ${result.done} ${result.done === 1 ? 'person' : 'people'}.`} />
          {result.failed.map((f, i) => <Message key={i} error={`${f.name}: ${f.reason}`} />)}
          <Button label="Back to People" onPress={() => router.back()} />
        </View>
      ) : !action ? (
        <ListCard>
          {options.filter((o) => o.roles.includes(role)).map((o, i) => (
            <ListRow key={o.key} first={i === 0} icon={o.icon} label={o.label} note={o.note} tone={o.key === 'mark_left' ? 'warn' : undefined}
              onPress={() => (o.key === 'message' ? router.replace({ pathname: '/message-group', params: { ids: ids.join(',') } }) : setAction(o.key))} />
          ))}
        </ListCard>
      ) : action === 'job_role' ? (
        <View>
          <T style={{ fontFamily: fontSemi, marginBottom: 10 }}>New job for all {ids.length}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
            {jobs.map((j) => (
              <Pressable key={j.id} accessibilityRole="button" accessibilityState={{ selected: j.id === jobId }} onPress={() => setJobId(j.id)}
                style={{ minHeight: 44, paddingHorizontal: 14, borderRadius: 14, justifyContent: 'center', borderWidth: 1,
                  borderColor: j.id === jobId ? colors.main : colors.line, backgroundColor: j.id === jobId ? colors.main : colors.card }}>
                <T style={{ fontFamily: fontSemi, color: j.id === jobId ? '#fff' : colors.text }}>{j.name}</T>
              </Pressable>
            ))}
          </View>
          <Button label="Change job" disabled={!jobId} busy={busy} onPress={() => jobId && run({ action: 'job_role', value: { job_role_id: jobId } })} />
        </View>
      ) : action === 'pay_rise' ? (
        <View>
          <Input label="New pay starts on (YYYY-MM-DD)" value={from} onChangeText={setFrom} autoCapitalize="none" />
          <Input label="Rise in percent" value={percent} onChangeText={(v) => { setPercent(v); if (v) setAmount(''); }} keyboardType="decimal-pad" placeholder="for example 5" />
          <Input label="Or a fixed rise in AED a month" value={amount} onChangeText={(v) => { setAmount(v); if (v) setPercent(''); }} keyboardType="decimal-pad" placeholder="for example 100" />
          <T style={{ color: colors.textSecondary, marginBottom: 12 }}>The basic salary goes up. Allowances stay the same. Percent rises are rounded to the nearest dirham.</T>
          <Button label="Give the rise" busy={busy} disabled={!valid.test(from) || !(Number(percent) > 0 || Number(amount) > 0)}
            onPress={() => run({ action: 'pay_rise', value: Number(percent) > 0 ? { from, percent: Number(percent) } : { from, amount_fils: Math.round(Number(amount) * 100) } })} />
        </View>
      ) : (
        <View>
          <Input label="Last working day (YYYY-MM-DD)" value={leftOn} onChangeText={setLeftOn} autoCapitalize="none" />
          <Input label="Reason (optional)" value={reason} onChangeText={setReason} />
          <Button label={`Mark ${ids.length} as left`} busy={busy} disabled={!valid.test(leftOn)} onPress={() => Alert.alert(
            `Mark ${ids.length} as left?`, 'Their duties after the last day are cancelled. Their salary records are kept.',
            [{ text: 'Cancel', style: 'cancel' }, { text: 'Mark as left', style: 'destructive', onPress: () => run({ action: 'mark_left', value: { left_on: leftOn, reason } }) }],
          )} />
        </View>
      )}
      <Message error={error} />
      {action && !result && <Button label="Back" kind="plain" onPress={() => setAction(null)} />}
    </Screen>
  );
}
