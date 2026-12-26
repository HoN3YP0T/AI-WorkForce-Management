import { fontHead } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

/** Minus, a number to type in, plus. */
export function Stepper({ value, label, onChange, disabled }: { value: number; label: string; onChange: (n: number) => void; disabled?: boolean }) {
  const button = (icon: 'remove' | 'add', name: string, to: number, off: boolean) => (
    <Pressable accessibilityRole="button" accessibilityLabel={name} disabled={off} onPress={() => onChange(to)} style={[s.step, { opacity: off ? 0.4 : 1 }]}><Ionicons name={icon} size={20} color={colors.main} /></Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      {button('remove', `One less ${label}`, value - 1, !!disabled || value <= 0)}
      <TextInput accessibilityLabel={`${label}, how many`} editable={!disabled} keyboardType="number-pad" maxLength={3} selectTextOnFocus value={value ? String(value) : ''} placeholder="0" placeholderTextColor={colors.textSecondary}
        onChangeText={(t) => onChange(Math.min(200, Number(t.replace(/\D/g, '')) || 0))} style={s.count} />
      {button('add', `One more ${label}`, value + 1, !!disabled || value >= 200)}
    </View>
  );
}

const s = StyleSheet.create({
  step: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  count: { width: 48, height: 44, padding: 0, textAlign: 'center', fontFamily: fontHead, fontSize: 19, color: colors.text },
});
