import { fillPost, fillSuggestions, isPlanningLimit, openPosts, type OpenPost, type Suggestion } from '@workforce/api';
import { Button, Input, Loading, Message, T, fontHead, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { dubaiTime, dubaiToday, longDay, minutesText } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

const initials = (n: string) => n.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();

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
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const db = supabase();
      const o = (await openPosts(db, date, date)).find((x) => x.post_id === postId);
      if (!o) throw new Error('This post is already filled, or was not found.');
      setPost(o);
      const s = await fillSuggestions(db, {
        hotelId: o.hotel_id, startsAt: o.starts_at, endsAt: o.ends_at, breakMinutes: o.break_minutes, jobRoleId: o.job_role_id,
        skillIds: o.required_skill_ids, languageIds: o.language_ids, outdoor: o.is_outdoor,
      });
      setList(s);
      setPick(s.find((x) => !x.blocked && !x.needs_override && x.has_skills) ?? null);
    })().catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [postId, date]);

  if (!post || !list) return error ? <View style={s.page}><Message error={error} /><Button label="Back" kind="plain" onPress={() => router.back()} /></View> : <Loading />;
  const startsIn = Math.round((new Date(post.starts_at).getTime() - Date.now()) / 60000);
  const when = date === dubaiToday() ? (startsIn > 0 ? `Today, starts in ${minutesText(startsIn)}` : 'Today, already started') : longDay(date);
  const needsReason = !!pick?.needs_override;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView contentContainerStyle={s.page}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, marginBottom: 16 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => router.back()} style={s.back}><T style={{ fontSize: 26 }}>‹</T></Pressable>
          <View>
            <T style={{ fontFamily: fontHead, fontSize: 32 }}>Fill a post</T>
            <T style={{ color: colors.textSecondary, fontSize: 17 }}>{post.hotel_name}</T>
          </View>
        </View>
        <View style={s.head}>
          <T style={{ color: colors.highlight, fontWeight: '600', fontSize: 17 }}>{when}</T>
          <T style={{ color: '#fff', fontFamily: fontHead, fontSize: 44, marginVertical: 6 }}>{`${dubaiTime(post.starts_at)} – ${dubaiTime(post.ends_at)}`}</T>
          <T style={{ color: '#fff', fontSize: 17 }}>{`${post.department}${post.area_note ? `, ${post.area_note.toLowerCase()}` : ''}.${post.missing > 1 ? ` ${post.missing} people needed.` : ''}`}</T>
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 12 }}>
          <T style={{ fontSize: 19, fontWeight: '700' }}>Best matches</T>
          <T style={{ color: colors.textSecondary }}>Off that day, right skill</T>
        </View>
        {list.map((x) => {
          const on = pick?.employee_id === x.employee_id;
          return (
            <Pressable key={x.employee_id} disabled={x.blocked} accessibilityRole="button" accessibilityState={{ selected: on, disabled: x.blocked }}
              onPress={() => { setPick(x); setReason(''); }}
              style={[s.sug, on && { borderColor: colors.main }, x.blocked && { backgroundColor: colors.quiet }]}>
              <View style={s.av}><T style={{ fontWeight: '700' }}>{initials(x.full_name)}</T></View>
              <View style={{ flex: 1 }}>
                <T style={{ fontSize: 18, fontWeight: '600' }}>{x.full_name}</T>
                <T style={{ color: x.problems.length ? colors.warning : colors.textSecondary }}>{(x.problems.length ? '⚠ ' : '') + x.reason}</T>
              </View>
              <T style={{ color: colors.textSecondary, fontWeight: '600' }}>{`${Math.round(x.week_minutes / 60)} h`}</T>
            </Pressable>
          );
        })}
        {list.length === 0 && <T style={{ color: colors.textSecondary }}>Nobody with this job is free.</T>}
        {needsReason && (isOwner
          ? <Input label="Over a planning limit. Write your reason (kept in the change history)" value={reason} onChangeText={setReason} multiline />
          : <Message error="Over a planning limit. Only the owner can give this duty, with a written reason." />)}
        <Message error={error} />
      </ScrollView>
      <View style={{ padding: 20, paddingTop: 0 }}>
        <Button label={pick ? `Send duty to ${pick.full_name.split(' ')[0]}` : 'Choose someone'} busy={busy}
          disabled={!pick || (needsReason && (!isOwner || reason.trim().length < 5))}
          onPress={async () => {
            if (!pick) return;
            setBusy(true);
            setError(null);
            try {
              await fillPost(supabase(), post, pick.employee_id, { send: true, overrideReason: needsReason ? reason : undefined });
              router.back();
            } catch (e) {
              setError(e instanceof Error ? (isPlanningLimit(e) ? `${e.message}. Only the owner can go over this.` : e.message) : String(e));
            } finally {
              setBusy(false);
            }
          }} />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  page: { padding: 20, paddingTop: 48, paddingBottom: 24 },
  back: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
  head: { backgroundColor: colors.main, borderRadius: 26, padding: 22, marginBottom: 20 },
  sug: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: colors.card, borderRadius: 22, padding: 16, marginBottom: 10, borderWidth: 2, borderColor: 'transparent' },
  av: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.quiet, alignItems: 'center', justifyContent: 'center' },
});
