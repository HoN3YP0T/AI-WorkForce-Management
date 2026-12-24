import { listHotels, type Hotel } from '@workforce/api';
import { Button, Card, Message, Screen, T, Title, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';

/** Hotels and restaurants we supply: add one, open one to change its details and posts. */
export default function Hotels() {
  const { profile } = useAuth();
  const canEdit = profile?.role === 'owner' || profile?.role === 'operations';
  const [rows, setRows] = useState<Hotel[]>([]);
  const [error, setError] = useState<string | null>(null);
  useFocusEffect(useCallback(() => { listHotels(supabase()).then(setRows).catch((e) => setError(e.message)); }, []));
  const active = rows.filter((h) => h.active);
  const stopped = rows.filter((h) => !h.active);
  return (
    <Screen>
      <Title sub="Hotels and restaurants">Clients</Title>
      {canEdit && (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}><Button label="Add hotel" kind="highlight" onPress={() => router.push('/hotels/edit')} /></View>
          <View style={{ flex: 1 }}><Button label="Shift times" kind="plain" onPress={() => router.push('/hotels/shifts')} /></View>
        </View>
      )}
      <Message error={error} />
      <Card style={{ paddingVertical: 4 }}>
        {active.map((h, i) => (
          <Pressable key={h.id} accessibilityRole="button" onPress={() => router.push(`/hotels/${h.id}`)}
            style={{ paddingVertical: 14, borderTopWidth: i ? 1 : 0, borderColor: colors.quiet, flexDirection: 'row', alignItems: 'center' }}>
            <View style={{ flex: 1 }}>
              <T style={{ fontSize: 18, fontWeight: '600' }}>{h.name}</T>
              <T style={{ color: colors.textSecondary }}>{h.address ?? h.short_name}</T>
            </View>
            <T style={{ fontSize: 26, color: colors.textSecondary }}>›</T>
          </Pressable>
        ))}
        {active.length === 0 && <T style={{ color: colors.textSecondary, paddingVertical: 12 }}>No hotels yet.</T>}
      </Card>
      {stopped.length > 0 && (
        <Card>
          <T style={{ fontWeight: '600', marginBottom: 4 }}>No longer supplied</T>
          {stopped.map((h) => (
            <Pressable key={h.id} accessibilityRole="button" onPress={() => router.push(`/hotels/${h.id}`)} style={{ paddingVertical: 10 }}>
              <T style={{ color: colors.textSecondary }}>{h.name}</T>
            </Pressable>
          ))}
        </Card>
      )}
    </Screen>
  );
}
