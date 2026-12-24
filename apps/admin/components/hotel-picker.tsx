import type { Hotel } from '@workforce/api';
import { SearchBox, Sheet, T, Tick, fontSemi } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

/** Choose one hotel out of many: shows the choice, opens a list with search. */
export function HotelPicker({ hotels, value, onChange }: { hotels: Hotel[]; value: string | null; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const now = hotels.find((h) => h.id === value);
  const list = hotels.filter((h) => `${h.name} ${h.short_name}`.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={now ? `Hotel: ${now.name}. Change` : 'Choose a hotel'} onPress={() => { setSearch(''); setOpen(true); }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, borderRadius: 20, paddingHorizontal: 14, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, marginBottom: 6 }}>
        <View style={{ width: 38, height: 38, borderRadius: 13, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="business-outline" size={18} color={colors.main} /></View>
        <T style={{ fontFamily: fontSemi, fontSize: 16, flex: 1, color: now ? colors.text : colors.textSecondary }}>{now?.name ?? 'Choose a hotel'}</T>
        <Ionicons name="chevron-down" size={18} color={colors.textSecondary} />
      </Pressable>
      <Sheet open={open} onClose={() => setOpen(false)} title="Hotel">
        {hotels.length > 6 && <View style={{ flexDirection: 'row', marginBottom: 12 }}><SearchBox value={search} onChange={setSearch} placeholder={`Find one of ${hotels.length} hotels`} /></View>}
        <View style={{ backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, overflow: 'hidden' }}>
          {list.map((h, i) => (
            <Pressable key={h.id} accessibilityRole="button" accessibilityState={{ selected: h.id === value }} onPress={() => { onChange(h.id); setOpen(false); }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 54, paddingHorizontal: 16, borderTopWidth: i ? 1 : 0, borderTopColor: colors.quiet }}>
              <T style={{ fontFamily: fontSemi, flex: 1 }}>{h.name}</T>{h.id === value ? <Tick on /> : null}
            </Pressable>
          ))}
          {list.length === 0 && <T style={{ color: colors.textSecondary, padding: 16 }}>No hotel with that name.</T>}
        </View>
      </Sheet>
    </>
  );
}
