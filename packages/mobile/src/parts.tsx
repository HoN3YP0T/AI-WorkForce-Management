import { colors, hues, type Hue } from '@workforce/tokens';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused, useRouter, useSegments } from 'expo-router';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { onDark } from './city';
import { fontBody, fontHead, fontSemi } from './fonts';
import { T, usePagePadding, type IconName } from './ui';

/** True inside a Screen, so Title knows it can reach the edges of the phone. */
const InScreen = createContext(false);

export function Screen({ children, scroll = true }: { children: ReactNode; scroll?: boolean }) {
  const pad = usePagePadding(32);
  const box = [p.screen, { paddingBottom: pad.paddingBottom }];
  return (
    <InScreen.Provider value>
      {scroll ? <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={box} keyboardShouldPersistTaps="handled">{children}</ScrollView> : <View style={box}>{children}</View>}
    </InScreen.Provider>
  );
}

/** The name of a screen, with a back arrow on every screen that opens from another one. Main screens use a blue top instead. */
export function Title({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  const inScreen = useContext(InScreen);
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const tab = (useSegments() as string[]).includes('(tabs)');
  const back = inScreen && !tab && router.canGoBack();
  return (
    <View style={{ flexDirection: 'row', alignItems: sub ? 'flex-start' : 'center', gap: 14, minHeight: 46, marginBottom: 20, paddingTop: inScreen ? Math.max(36, insets.top + 14) : 0 }}>
      {back ? <IconButton icon="arrow-back" label="Back" onPress={() => router.back()} /> : null}
      <View style={{ flex: 1, minWidth: 0, minHeight: 46, justifyContent: 'center' }}>
        <Text accessibilityRole="header" style={[p.title, back ? { fontSize: 25 } : null]}>{children}</Text>
        {sub ? <Text style={{ fontFamily: fontBody, fontSize: 15.5, marginTop: 3, color: colors.textSecondary }}>{sub}</Text> : null}
      </View>
    </View>
  );
}

/** Title line of a dark top: small line above, big title, round buttons on the right, back arrow on inner screens. */
export function DarkTitle({ title, sub, onBack, right }: { title: string; sub?: string; onBack?: () => void; right?: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52 }}>
      {onBack ? <IconButton dark icon="arrow-back" label="Back" onPress={onBack} /> : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        {sub ? <Text style={{ fontFamily: fontBody, fontSize: 14, color: colors.heroText }}>{sub}</Text> : null}
        <Text numberOfLines={1} style={{ fontFamily: fontHead, fontSize: onBack ? 24 : 31, letterSpacing: -0.7, color: '#FFFFFF' }}>{title}</Text>
      </View>
      {right}
    </View>
  );
}

export function IconButton({ icon, label, onPress, dark, dot, size = 46 }: { icon: IconName; label: string; onPress: () => void; dark?: boolean; dot?: boolean; size?: number }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={6}
      style={{ width: size, height: size, borderRadius: size * 0.35, alignItems: 'center', justifyContent: 'center', backgroundColor: dark ? onDark.button : colors.card, borderWidth: dark ? 0 : 1, borderColor: colors.line }}>
      <Ionicons name={icon} size={21} color={dark ? '#FFFFFF' : colors.text} />
      {dot ? <View style={{ position: 'absolute', top: 10, right: 11, width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent, borderWidth: 2, borderColor: dark ? colors.main : colors.card }} /> : null}
    </Pressable>
  );
}

const SHORTCUT_HUES: Hue[] = ['green', 'sun', 'violet', 'blue'];

/** A row of up to four coloured shortcuts. `main` is solid blue, `warn` is coral, the rest take the next soft colour. */
export function Shortcuts({ items }: { items: { icon: IconName; label: string; onPress: () => void; main?: boolean; warn?: boolean }[] }) {
  let k = 0;
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      {items.map((x) => {
        const hue = hues[x.warn ? 'coral' : x.main ? 'blue' : SHORTCUT_HUES[k++ % 4]!];
        const fg = x.main ? '#FFFFFF' : hue.ink;
        return (
          <Pressable key={x.label} accessibilityRole="button" onPress={x.onPress}
            style={{ flex: 1, minHeight: 82, borderRadius: 22, alignItems: 'center', justifyContent: 'center', gap: 7, paddingHorizontal: 3, backgroundColor: x.main ? colors.main : hue.soft }}>
            <Ionicons name={x.icon} size={25} color={fg} />
            <Text numberOfLines={2} style={{ fontFamily: fontSemi, fontSize: 13, color: fg, textAlign: 'center' }}>{x.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** One choice out of a few, in a row that scrolls sideways when it does not fit. */
export function Segments<V extends string | number>({ options, value, onChange, dark }: { options: { value: V; label: string }[]; value: V; onChange: (v: V) => void; dark?: boolean }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, marginHorizontal: -20 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 20 }} keyboardShouldPersistTaps="handled">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable key={String(o.value)} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => onChange(o.value)}
            style={{ minHeight: 42, paddingHorizontal: 15, borderRadius: 21, justifyContent: 'center', borderWidth: dark || on ? 0 : 1, borderColor: colors.line,
              backgroundColor: on ? (dark ? colors.highlight : colors.main) : dark ? onDark.fill : colors.card }}>
            <Text style={{ fontFamily: fontSemi, fontSize: 14, color: on ? (dark ? colors.main : '#FFFFFF') : dark ? '#FFFFFF' : colors.text }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function SearchBox({ value, onChange, placeholder, dark }: { value: string; onChange: (v: string) => void; placeholder: string; dark?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 50, borderRadius: 25, paddingHorizontal: 16, flex: 1, backgroundColor: dark ? onDark.fill : colors.card, borderWidth: dark ? 0 : 1, borderColor: colors.line }}>
      <Ionicons name="search" size={19} color={dark ? colors.heroText : colors.textSecondary} />
      <TextInput value={value} onChangeText={onChange} placeholder={placeholder} accessibilityLabel={placeholder} placeholderTextColor={dark ? colors.heroText : colors.textSecondary}
        style={{ flex: 1, minWidth: 0, minHeight: 48, fontFamily: fontBody, fontSize: 16, color: dark ? '#FFFFFF' : colors.text }} />
      {value ? <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => onChange('')} hitSlop={10}><Ionicons name="close-circle" size={20} color={dark ? colors.heroText : colors.textSecondary} /></Pressable> : null}
    </View>
  );
}

/** A panel that slides up over the screen. Tap outside or the cross to close it. */
export function Sheet({ open, onClose, title, sub, children }: { open: boolean; onClose: () => void; title: string; sub?: string; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable accessibilityLabel="Close" onPress={onClose} style={{ flex: 1, backgroundColor: 'rgba(11,21,80,0.55)' }} />
      <View style={{ maxHeight: '88%', backgroundColor: colors.background, borderTopLeftRadius: 32, borderTopRightRadius: 32, marginTop: -32 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, padding: 20, paddingBottom: 12 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: fontHead, fontSize: 22, letterSpacing: -0.4, color: colors.text }}>{title}</Text>
            {sub ? <T style={{ color: colors.textSecondary, fontSize: 15, marginTop: 3 }}>{sub}</T> : null}
          </View>
          <IconButton icon="close" label="Close" onPress={onClose} size={42} />
        </View>
        <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 24 }} keyboardShouldPersistTaps="handled">{children}</ScrollView>
      </View>
    </Modal>
  );
}

/** Compact button for use inside rows and cards. */
export function SmallButton({ label, onPress, kind = 'main', icon, busy, disabled }: { label: string; onPress: () => void; kind?: 'main' | 'light' | 'accent' | 'tint' | 'quiet' | 'dark'; icon?: IconName; busy?: boolean; disabled?: boolean }) {
  const [bg, fg] = disabled ? [colors.disabled, colors.textSecondary] : { main: [colors.main, '#FFFFFF'], light: ['#FFFFFF', colors.main], accent: [colors.accentStrong, '#FFFFFF'], tint: [colors.tint, colors.main], quiet: [colors.quiet, colors.text], dark: [onDark.fill, '#FFFFFF'] }[kind];
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!disabled || !!busy }} disabled={disabled || busy} onPress={onPress}
      style={{ minHeight: 44, minWidth: 44, paddingHorizontal: label ? 15 : 0, borderRadius: 15, backgroundColor: bg, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
      {busy ? <ActivityIndicator color={fg} size="small" /> : <>{icon ? <Ionicons name={icon} size={17} color={fg} /> : null}{label ? <Text style={{ fontFamily: fontSemi, fontSize: 14.5, color: fg }}>{label}</Text> : null}</>}
    </Pressable>
  );
}

export function Tick({ on }: { on: boolean }) {
  return (
    <View style={{ width: 26, height: 26, borderRadius: 9, borderWidth: 2, alignItems: 'center', justifyContent: 'center', borderColor: on ? colors.main : '#B4BBD0', backgroundColor: on ? colors.main : 'transparent' }}>
      {on ? <Ionicons name="checkmark" size={16} color="#FFFFFF" /> : null}
    </View>
  );
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Choose a date years ahead with three taps: year, month, day. Nothing to type. */
export function DatePick({ value, onChange, years = 11 }: { value: string | null; onChange: (date: string | null) => void; years?: number }) {
  const [year, setYear] = useState(value ? Number(value.slice(0, 4)) : 0);
  const [month, setMonth] = useState(value ? Number(value.slice(5, 7)) : 0);
  const [day, setDay] = useState(value ? Number(value.slice(8)) : 0);
  const now = new Date().getFullYear();
  const first = value ? Math.min(now, Number(value.slice(0, 4))) : now;
  const days = (y: number, m: number) => new Date(Date.UTC(y || 2028, m || 1, 0)).getUTCDate();
  const set = (y: number, m: number, d: number) => {
    const fit = Math.min(d, days(y, m));
    setYear(y); setMonth(m); setDay(fit);
    onChange(y && m && fit ? `${y}-${String(m).padStart(2, '0')}-${String(fit).padStart(2, '0')}` : null);
  };
  const cell = (on: boolean, label: string, a11y: string, press: () => void, width: `${number}%`, height: number) => (
    <Pressable key={a11y} accessibilityRole="button" accessibilityLabel={a11y} accessibilityState={{ selected: on }} onPress={press}
      style={{ width, height, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? colors.main : 'transparent' }}>
      <Text style={{ fontFamily: fontSemi, fontSize: 16, color: on ? '#FFFFFF' : colors.text }}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={{ backgroundColor: colors.card, borderRadius: 24, borderWidth: 1, borderColor: colors.line, padding: 12, gap: 10 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>{Array.from({ length: years + 1 }, (_, i) => first + i).map((y) => cell(y === year, String(y), `Year ${y}`, () => set(y, month, day), '16.66%', 44))}</View>
      <View style={{ height: 1, backgroundColor: colors.quiet }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>{MONTH_NAMES.map((m, i) => cell(i + 1 === month, m, m, () => set(year, i + 1, day), '16.66%', 44))}</View>
      <View style={{ height: 1, backgroundColor: colors.quiet }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>{Array.from({ length: days(year, month) }, (_, i) => i + 1).map((d) => cell(d === day, String(d), `Day ${d}`, () => set(year, month, d), '14.28%', 42))}</View>
    </View>
  );
}

const p = StyleSheet.create({
  screen: { paddingHorizontal: 20, backgroundColor: colors.background, flexGrow: 1 },
  title: { fontFamily: fontHead, fontSize: 31, letterSpacing: -0.7, color: colors.text },
});
