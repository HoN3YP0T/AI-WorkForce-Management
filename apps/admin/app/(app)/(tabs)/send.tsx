import { hotelGroups, shortDay } from '@workforce/api';
import { DarkTitle, DarkTop, IconButton, Message, SearchBox, SectionLabel, Segments, T, fontSemi } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { addDays, dubaiToday } from '@workforce/validation';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { useSend } from '../../../lib/send';

const TONE = { todo: colors.warning, wait: colors.warning, ok: colors.good, none: colors.textSecondary };

/** The everyday job: the hotel, then the shift and the people, send. */
export default function Send() {
  const { board, s } = useSend();
  const [focused, setFocused] = useState(true);
  const [find, setFind] = useState('');
  const today = dubaiToday();
  useFocusEffect(useCallback(() => { setFocused(true); board.open({ hotelId: null }); return () => setFocused(false); }, [board]));

  const groups = hotelGroups(s, find);

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={{ paddingBottom: 28 }} keyboardShouldPersistTaps="handled">
      <DarkTop focused={focused}>
        <DarkTitle title="Send staff" sub="Hotel, shift, people. Pick the hotel first" right={<IconButton dark icon="mail-open-outline" label="Paste a hotel’s message" onPress={() => router.push('/hotel-message')} />} />
        <View style={{ marginTop: 14 }}><Segments dark value={s.date} onChange={(date) => board.open({ date, hotelId: null })} options={Array.from({ length: 14 }, (_, i) => addDays(today, i)).map((d) => ({ value: d, label: shortDay(d, today) }))} /></View>
        <View style={{ flexDirection: 'row', marginTop: 14 }}><SearchBox dark value={find} onChange={setFind} placeholder="Find a hotel" /></View>
      </DarkTop>
      <View style={{ paddingHorizontal: 20, paddingTop: 16 }}>
        <Message error={s.error} />
        {!s.hotels && !s.error && <ActivityIndicator color={colors.main} style={{ paddingVertical: 60 }} />}
        {groups.map((g) => (
          <View key={g.title} style={{ marginBottom: 14 }}>
            <SectionLabel>{`${g.title}, ${g.rows.length}`}</SectionLabel>
            <View style={{ backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, overflow: 'hidden' }}>
              {g.rows.map((x, k) => (
                <Pressable key={x.h.id} accessibilityRole="button" accessibilityLabel={`${x.h.name}, ${x.text || 'nothing planned'}`} onPress={() => router.push({ pathname: '/send-hotel', params: { hotel: x.h.id, date: s.date } })}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 56, paddingHorizontal: 16, borderTopWidth: k ? 1 : 0, borderTopColor: colors.quiet }}>
                  <T style={{ fontFamily: fontSemi, fontSize: 16.5, flex: 1 }}>{x.h.short}</T>
                  {!!x.text && <T style={{ fontFamily: fontSemi, fontSize: 14, color: TONE[x.tone] }}>{x.text}</T>}
                  <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
                </Pressable>
              ))}
            </View>
          </View>
        ))}
        {s.hotels && !groups.length && <T style={{ color: colors.textSecondary }}>No hotel with that name.</T>}
      </View>
    </ScrollView>
  );
}
