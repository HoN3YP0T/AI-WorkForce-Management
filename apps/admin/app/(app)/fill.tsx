import { dutyTold, fillPost, fillSuggestions, isPlanningLimit, openPosts, type OpenPost, type Suggestion } from '@workforce/api';
import { Avatar, Button, DarkTitle, DarkTop, Input, Loading, Message, Screen, T, Title, fontHead, fontSemi, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { dubaiTime, dubaiToday, longDay, minutesText } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';


/** Fill a post (design: admin-2-fill-a-post). Unsafe choices are shown but blocked, with the reason. */
export default function Fill() {
  const { post: postId, date } = useLocalSearchParams<{ post: string; date: string }>();
  const { profile } = useAuth();
  const isOwner = profile?.role === 'owner';
  const [post, setPost] = useState<OpenPost | null>(null);
  const [list, setList] = useState<Suggestion[] | null>(null);
  const [pick, setPick] = useState<Suggestion | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const [busy, setBusy] = useState(false);

  // The place and the best free people for it. False when nobody is missing any more.
  const load = useCallback(async () => {
    const db = supabase();
    const o = (await openPosts(db, date, date)).find((x) => x.post_id === postId);
    if (!o || o.missing < 1) return false;
    setPost(o);
    const s = await fillSuggestions(db, {
      hotelId: o.hotel_id, startsAt: o.starts_at, endsAt: o.ends_at, breakMinutes: o.break_minutes, jobRoleId: o.job_role_id,
      skillIds: o.required_skill_ids, languageIds: o.language_ids, outdoor: o.is_outdoor,
    });
    setList(s);
    setPick(s.find((x) => !x.blocked && !x.needs_override && x.has_skills) ?? null);
    return true;
  }, [postId, date]);
  useEffect(() => {
    load().then((open) => { if (!open) setError('This post is already filled, or was not found.'); })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [load]);

  if (!post || !list) return error ? <Screen><Title>Fill a place</Title><Message error={error} /></Screen> : <Loading />;
  const startsIn = Math.round((new Date(post.starts_at).getTime() - Date.now()) / 60000);
  const when = date === dubaiToday() ? (startsIn > 0 ? `Today, starts in ${minutesText(startsIn)}` : 'Today, already started') : longDay(date);
  const needsReason = !!pick?.needs_override;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView contentContainerStyle={s.page}>
        <DarkTop style={{ marginHorizontal: -20, marginBottom: 18 }}>
          <DarkTitle title="Fill a place" sub={post.hotel_name} onBack={() => router.back()} />
          <View style={{ height: 14 }} />
          <T style={{ color: colors.highlight, fontWeight: '600', fontSize: 17 }}>{when}</T>
          <T style={{ color: '#fff', fontFamily: fontHead, fontSize: 38, marginVertical: 6 }}>{`${dubaiTime(post.starts_at)} – ${dubaiTime(post.ends_at)}`}</T>
          <T style={{ color: '#fff', fontSize: 17 }}>{`${post.department}${post.area_note ? `, ${post.area_note.toLowerCase()}` : ''}.${post.missing > 1 ? ` ${post.missing} people needed.` : ''}`}</T>
        </DarkTop>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 12 }}>
          <T style={{ fontSize: 19, fontWeight: '700' }}>{full ? 'This place is full' : ok ? 'Pick the next person' : 'Best matches'}</T>
          {!full && <T style={{ color: colors.textSecondary }}>Off that day, right skill</T>}
        </View>
        {!full && list.map((x) => {
          const on = pick?.employee_id === x.employee_id;
          return (
            <Pressable key={x.employee_id} disabled={x.blocked} accessibilityRole="button" accessibilityState={{ selected: on, disabled: x.blocked }}
              onPress={() => { setPick(x); setReason(''); }}
              style={[s.sug, on && { borderColor: colors.main }, x.blocked && { backgroundColor: colors.quiet }]}>
              <Avatar name={x.full_name} size={44} />
              <View style={{ flex: 1 }}>
                <T style={{ fontFamily: fontSemi, fontSize: 16 }}>{x.full_name}</T>
                <T style={{ color: x.problems.length ? colors.warning : colors.textSecondary }}>{(x.problems.length ? '⚠ ' : '') + x.reason}</T>
              </View>
              <T style={{ color: colors.textSecondary, fontWeight: '600' }}>{`${Math.round(x.week_minutes / 60)} h`}</T>
            </Pressable>
          );
        })}
        {!full && list.length === 0 && <T style={{ color: colors.textSecondary }}>Nobody with this job is free.</T>}
        {!full && needsReason && (isOwner
          ? <Input label="Over a planning limit. Write your reason (kept in the change history)" value={reason} onChangeText={setReason} multiline />
          : <Message error="Over a planning limit. Only the owner can give this duty, with a written reason." />)}
      </ScrollView>
      <View style={{ padding: 20, paddingTop: 0 }}>
        <Message error={error} ok={ok} />
        {full ? <Button label="Done" onPress={() => router.back()} /> : <Button label={pick ? `Send duty to ${pick.full_name.split(' ')[0]}` : 'Choose someone'} busy={busy}
          disabled={!pick || (needsReason && (!isOwner || reason.trim().length < 5))}
          onPress={async () => {
            if (!pick) return;
            setBusy(true);
            setError(null);
            setOk(null);
            try {
              await fillPost(supabase(), post, pick.employee_id, { send: true, overrideReason: needsReason ? reason : undefined });
              setOk(await dutyTold(supabase(), { id: pick.employee_id, name: pick.full_name }));
              setReason('');
              if (!(await load().catch(() => true))) setFull(true);
            } catch (e) {
              setError(e instanceof Error ? (isPlanningLimit(e) ? `${e.message}. Only the owner can go over this.` : e.message) : String(e));
            } finally {
              setBusy(false);
            }
          }} />}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  page: { paddingHorizontal: 20, paddingBottom: 24 },
  sug: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: colors.card, borderRadius: 22, padding: 16, marginBottom: 10, borderWidth: 2, borderColor: 'transparent' },
});
