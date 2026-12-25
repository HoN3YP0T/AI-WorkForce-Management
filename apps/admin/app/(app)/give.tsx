import { dutyTold, employeeWeekDuties, fillPost, getEmployee, isPlanningLimit, openPosts, type Employee, type OpenPost } from '@workforce/api';
import { Button, Card, Input, Loading, Message, Screen, T, Title, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, addDays, dubaiTime, dubaiToday, isoWeekday } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

/** Give a duty from the staff record: empty posts for this person's job, on the days they are free in the next 7. */
export default function Give() {
  const { employee } = useLocalSearchParams<{ employee: string }>();
  const [e, setE] = useState<Employee | null>(null);
  const [posts, setPosts] = useState<OpenPost[] | null>(null);
  const [pick, setPick] = useState<OpenPost | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const isOwner = useAuth().profile?.role === 'owner';

  useEffect(() => {
    (async () => {
      const db = supabase();
      const person = await getEmployee(db, employee);
      if (!person) throw new Error('Staff not found');
      setE(person);
      const today = dubaiToday();
      const [all, theirs] = await Promise.all([openPosts(db, today, addDays(today, 6)), employeeWeekDuties(db, employee, today)]);
      const works = new Set(theirs.map((d) => d.work_date));
      setPosts(all.filter((p) => p.missing > 0 && !works.has(p.work_date) && p.job_role_id === person.job_role_id && new Date(p.starts_at).getTime() > Date.now()));
    })().catch((x) => setError(x instanceof Error ? x.message : String(x)));
  }, [employee]);

  if (!e || !posts) return error ? <Screen><Message error={error} /></Screen> : <Loading />;
  return (
    <Screen>
      <Title sub={`${e.job_roles?.name ?? ''} posts still empty, on days ${e.full_name.split(' ')[0]} is free`}>{`Give ${e.full_name.split(' ')[0]} a duty`}</Title>
      {posts.map((p) => {
        const on = pick?.post_id === p.post_id && pick.work_date === p.work_date;
        return (
          <Pressable key={p.post_id + p.work_date} onPress={() => { setPick(p); setError(null); setOk(null); setLimit(null); }} accessibilityRole="button" accessibilityState={{ selected: on }}>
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
      {posts.length === 0 && <T style={{ color: colors.textSecondary }}>{`No empty ${e.job_roles?.name ?? ''} posts in the next 7 days on a day ${e.full_name.split(' ')[0]} is free. You can still give a duty at any hotel and time.`}</T>}
      {limit && isOwner ? (
        <View style={{ marginTop: 4 }}>
          <T style={{ color: colors.warning, marginBottom: 8 }}>{`⚠ ${limit}`}</T>
          <Input label="Your reason for going over this limit" value={reason} onChangeText={setReason} />
        </View>
      ) : null}
      <Message error={error} ok={ok} />
      <Button label={pick ? (limit && isOwner ? 'Send duty anyway' : 'Send duty') : 'Choose a post'} disabled={!pick} busy={busy} onPress={async () => {
        if (!pick) return;
        if (limit && reason.trim().length < 5) return setError('Write the reason for going over the limit (at least 5 letters).');
        setBusy(true);
        setError(null);
        try {
          await fillPost(supabase(), pick, e.id, { send: true, overrideReason: limit ? reason.trim() : undefined });
          setOk(await dutyTold(supabase(), { id: e.id, name: e.full_name }));
          setLimit(null);
          setReason('');
          setPosts(posts.filter((x) => x.work_date !== pick.work_date));
          setPick(null);
        } catch (x) {
          if (isPlanningLimit(x)) {
            setLimit((x as Error).message);
            if (!isOwner) setError(`${(x as Error).message}. Only the owner can go over this, with a written reason.`);
          } else setError(x instanceof Error ? x.message : String(x));
        } finally {
          setBusy(false);
        }
      }} />
      <Button label="Any hotel, day and time" kind="quiet" onPress={() => router.push({ pathname: '/give-many', params: { ids: e.id } })} />
      <Button label="Back" kind="plain" onPress={() => router.back()} />
    </Screen>
  );
}
