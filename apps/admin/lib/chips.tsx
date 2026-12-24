import { T } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { Pressable, StyleSheet, View } from 'react-native';

/** Pick one (or several, with `multi`) from a row of chips. */
export function Chips<V extends string | number>({ label, options, value, onChange }: {
  label?: string; options: { value: V; label: string }[]; value: V | V[] | null; onChange: (v: V) => void;
}) {
  const on = (v: V) => (Array.isArray(value) ? value.includes(v) : value === v);
  return (
    <View style={{ marginBottom: 16 }}>
      {label ? <T style={s.label}>{label}</T> : null}
      <View style={s.row}>
        {options.map((o) => (
          <Pressable key={String(o.value)} accessibilityRole="button" accessibilityState={{ selected: on(o.value) }}
            onPress={() => onChange(o.value)} style={[s.chip, on(o.value) && { backgroundColor: colors.main }]}>
            <T style={{ fontWeight: '600', color: on(o.value) ? '#FFFFFF' : colors.text }}>{o.label}</T>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  label: { fontSize: 14, color: colors.textSecondary, marginBottom: 6 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 44, paddingHorizontal: 14, borderRadius: 14, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, justifyContent: 'center' },
});
