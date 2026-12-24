import { fillPost, getEmployee, openPosts, type Employee, type OpenPost } from '@workforce/api';
import { Button, Card, Loading, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, addDays, dubaiTime, dubaiToday, isoWeekday } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

/** Give a duty from the staff record: empty posts in the next 7 days for this person's job. */
export default function Give() {
  const { employee } = useLocalSearchParams<{ employee: string }>();
  const [e, setE] = useState<Employee | null>(null);
  const [posts, setPosts] = useState<OpenPost[] | null>(null);
  const [pick, setPick] = useState<OpenPost | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const db = supabase();
      const person = await getEmployee(db, employee);
      if (!person) throw new Error('Staff not found');
      setE(person);
      const today = dubaiToday();
      const all = await openPosts(db, today, addDays(today, 6));
      setPosts(all.filter((p) => p.missing > 0 && p.job_role_id === person.job_role_id && new Date(p.starts_at).getTime() > Date.now()));
    })().catch((x) => setError(x instanceof Error ? x.message : String(x)));
  }, [employee]);

  if (!e || !posts) return error ? <Screen><Message error={error} /></Screen> : <Loading />;
  return (
    <Screen>
      <Title sub={`${e.job_roles?.name ?? ''} posts still empty this week`}>{`Give ${e.full_name.split(' ')[0]} a duty`}</Title>
      {posts.map((p) => {
        const on = pick?.post_id === p.post_id && pick.work_date === p.work_date;
        return (
          <Pressable key={p.post_id + p.work_date} onPress={() => { setPick(p); setError(null); setOk(null); }} accessibilityRole="button" accessibilityState={{ selected: on }}>
            <Card style={on ? { borderWidth: 2, borderColor: colors.main } : undefined}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <T style={{ fontSize: 18, fontWeight: '600' }}>{`${WEEKDAY_SHORT[isoWeekday(p.work_date) - 1]} ${Number(p.work_date.slice(8))}, ${dubaiTime(p.starts_at)} – ${dubaiTime(p.ends_at)}`}</T>
                <T style={{ color: colors.warning, fontWeight: '600' }}>{`${p.missing} empty`}</T>
              </View>
              <T style={{ color: colors.textSecondary }}>{`${p.hotel_name}, ${p.department}`}</T>
            </Card>
          </Pressable>
        );
      })}
      {posts.length === 0 && <T style={{ color: colors.textSecondary }}>{`No empty ${e.job_roles?.name ?? ''} posts in the next 7 days. Duties are given to posts that match the person's designation; add posts for it on the website under Hotels.`}</T>}
      <Message error={error} ok={ok} />
      <Button label={pick ? 'Send duty' : 'Choose a post'} disabled={!pick} busy={busy} onPress={async () => {
        if (!pick) return;
        setBusy(true);
        try {
          await fillPost(supabase(), pick, e.id, { send: true });
          setOk(`Sent to ${e.full_name.split(' ')[0]}.`);
          setPosts(posts.filter((x) => x !== pick));
          setPick(null);
        } catch (x) {
          setError(x instanceof Error ? x.message : String(x));
        } finally {
          setBusy(false);
        }
      }} />
      <Button label="Back" kind="plain" onPress={() => router.back()} />
    </Screen>
  );
}
