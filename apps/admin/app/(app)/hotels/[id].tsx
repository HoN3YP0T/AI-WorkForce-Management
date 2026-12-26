import { getHotel, listPosts, type Hotel, type HotelPost } from '@workforce/api';
import { Button, Card, Loading, Message, Row, Screen, T, Title, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT } from '@workforce/validation';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';

export const daysText = (d: number[]) =>
  d.length === 7 ? 'Every day' : [...d].sort().map((x) => WEEKDAY_SHORT[x - 1]).join(', ');
export const shiftText = (p: HotelPost) =>
  p.shift_templates ? `${p.shift_templates.name}, ${p.shift_templates.start_time.slice(0, 5)} to ${p.shift_templates.end_time.slice(0, 5)}` : '';

/** One hotel: its details and the posts it needs per shift. */
export default function HotelPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { profile } = useAuth();
  const canEdit = profile?.role === 'owner' || profile?.role === 'operations';
  const [h, setH] = useState<Hotel | null>(null);
  const [posts, setPosts] = useState<HotelPost[]>([]);
  const [error, setError] = useState<string | null>(null);
  useFocusEffect(useCallback(() => {
    const db = supabase();
    Promise.all([getHotel(db, id), listPosts(db, id)]).then(([x, p]) => { setH(x); setPosts(p); }).catch((e) => setError(e.message));
  }, [id]));
  if (!h) return error ? <Screen><Message error={error} /></Screen> : <Loading />;
  const today = new Date().toISOString().slice(0, 10);
  const live = posts.filter((p) => !p.valid_to || p.valid_to >= today);
  const people = live.reduce((n, p) => n + p.count_needed, 0);
  return (
    <Screen>
      <Title sub={h.active ? h.address ?? h.short_name : 'No longer supplied'}>{h.name}</Title>
      <Card>
        <Row label="Clock-in distance" value={`${h.clock_radius_m} m`} />
        <Row label="Contact" value={[h.contact_name, h.contact_phone].filter(Boolean).join(', ') || 'Not set'} />
        <Row label="People needed a day" value={String(people)} />
      </Card>
      {(profile?.role === 'owner' || profile?.role === 'operations') && <Button label="Send staff" onPress={() => router.push({ pathname: '/send-hotel', params: { hotel: h.id } })} />}
      <Button label="Weekly schedule" kind="plain" onPress={() => router.push({ pathname: '/schedule', params: { hotel: h.id } })} />
      {canEdit && <Button label="Edit hotel" kind="plain" onPress={() => router.push({ pathname: '/hotels/edit', params: { id: h.id } })} />}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 8, marginBottom: 8 }}>
        <T style={{ fontSize: 20, fontWeight: '600' }}>Posts per shift</T>
        <T style={{ color: colors.textSecondary }}>{`${live.length} posts`}</T>
      </View>
      {live.map((p) => (
        <Pressable key={p.id} disabled={!canEdit} accessibilityRole="button"
          onPress={() => router.push({ pathname: '/hotels/post', params: { hotel: h.id, id: p.id } })}>
          <Card>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <T style={{ fontSize: 18, fontWeight: '600', flex: 1 }}>{`${p.job_roles?.name ?? ''}, ${p.department}`}</T>
              <T style={{ fontWeight: '700' }}>{`${p.count_needed} ${p.count_needed === 1 ? 'person' : 'people'}`}</T>
            </View>
            <T style={{ color: colors.textSecondary }}>{shiftText(p)}</T>
            <T style={{ color: colors.textSecondary }}>{`${h.fixed_week ? daysText(p.weekdays) || 'No day' : 'Days are picked for each week'}${p.valid_to ? `, last day ${p.valid_to}` : ''}`}</T>
          </Card>
        </Pressable>
      ))}
      {live.length === 0 && <T style={{ color: colors.textSecondary, marginBottom: 12 }}>No posts yet. Add the posts this hotel needs so they show on the roster.</T>}
      {canEdit && h.active && <Button label="Add post" onPress={() => router.push({ pathname: '/hotels/post', params: { hotel: h.id } })} />}
    </Screen>
  );
}
