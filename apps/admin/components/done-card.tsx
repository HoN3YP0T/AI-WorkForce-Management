import { autoLine, type AutoToday } from '@workforce/api';
import { T, fontHead, fontSemi } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { dubaiTime } from '@workforce/validation';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

const FEW = 3;

/** What the program did by itself today, newest first. The owner can open its settings from here. */
export function DoneCard({ a, onSettings }: { a: AutoToday; onSettings?: () => void }) {
  const [all, setAll] = useState(false);
  const on = Object.values(a.on).some(Boolean);
  const list = all ? a.done : a.done.slice(0, FEW);
  return (
    <View style={{ backgroundColor: colors.card, borderRadius: 24, borderWidth: 1, borderColor: colors.line, padding: 16, marginBottom: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <T style={{ fontFamily: fontHead, fontSize: 19, flex: 1 }}>Done for you today</T>
        {onSettings && (
          <Pressable accessibilityRole="button" accessibilityLabel="Change what is done for you" onPress={onSettings} hitSlop={12} style={{ minHeight: 32, justifyContent: 'center' }}>
            <T style={{ fontFamily: fontSemi, color: colors.main, fontSize: 15 }}>Change</T>
          </Pressable>
        )}
      </View>
      {a.done.length === 0 && <T style={{ color: colors.textSecondary, fontSize: 15, marginTop: 6 }}>{on ? 'Nothing was needed yet. It checks every 5 minutes.' : 'The automatic part is off.'}</T>}
      {list.map((d, i) => {
        const t = autoLine(d);
        return (
          <View key={`${d.kind}${i}`} style={{ flexDirection: 'row', gap: 12, marginTop: 14 }}>
            <View style={{ width: 28, height: 28, borderRadius: 10, backgroundColor: colors.goodSoft, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="checkmark" size={17} color={colors.good} /></View>
            <View style={{ flex: 1 }}>
              <T style={{ fontFamily: fontSemi, fontSize: 15.5 }}>{t.title}</T>
              {t.sub ? <T style={{ color: colors.textSecondary, fontSize: 14, marginTop: 1 }}>{t.sub}</T> : null}
            </View>
            <T style={{ color: colors.textSecondary, fontSize: 14 }}>{dubaiTime(d.at)}</T>
          </View>
        );
      })}
      {a.done.length > FEW && (
        <Pressable accessibilityRole="button" onPress={() => setAll(!all)} style={{ minHeight: 44, justifyContent: 'center', marginTop: 8, marginBottom: -8 }}>
          <T style={{ fontFamily: fontSemi, color: colors.main, fontSize: 15 }}>{all ? 'Show fewer' : `Show all ${a.done.length}`}</T>
        </Pressable>
      )}
    </View>
  );
}
