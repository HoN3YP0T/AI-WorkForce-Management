import type { ControlHour } from '@workforce/api';
import { colors } from '@workforce/tokens';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused, useRouter, useSegments } from 'expo-router';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { T, fontBody, fontHead, fontSemi, usePagePadding, type IconName } from './ui';

/** Lines and quiet fills on dark green. */
export const onDark = { line: 'rgba(255,255,255,0.16)', fill: 'rgba(255,255,255,0.10)', teal: '#5FA396', warn: '#FFB49C' } as const;

/**
 * Dark green top of a screen, up to the edges of the phone and behind the clock and battery.
 * Pass `focused` (useIsFocused) so the phone's own icons turn white only while this screen shows.
 */
export function DarkTop({ children, focused = true, style }: { children: ReactNode; focused?: boolean; style?: ViewStyle }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[p.top, { paddingTop: Math.max(36, insets.top + 14) }, style]}>
      {focused ? <StatusBar barStyle="light-content" /> : null}
      {children}
    </View>
  );
}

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

/** The name of a screen, on dark green to the edges, with a back arrow on every screen that opens from another one. */
export function Title({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  const inScreen = useContext(InScreen);
  const focused = useIsFocused();
  const router = useRouter();
  const tab = (useSegments() as string[]).includes('(tabs)');
  const back = !tab && router.canGoBack();
  const words = (
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text accessibilityRole="header" style={[p.title, back ? { fontSize: 24 } : null, inScreen ? null : { color: colors.text }]}>{children}</Text>
      {sub ? <Text style={{ fontFamily: fontBody, fontSize: 15, marginTop: 4, color: inScreen ? colors.heroText : colors.textSecondary }}>{sub}</Text> : null}
    </View>
  );
  if (!inScreen) return <View style={{ flexDirection: 'row', marginBottom: 20 }}>{words}</View>;
  return (
    <DarkTop focused={focused} style={{ marginHorizontal: -20, marginBottom: 20 }}>
      <View style={{ flexDirection: 'row', alignItems: sub ? 'flex-start' : 'center', gap: 14, minHeight: 46 }}>
        {back ? <IconButton dark icon="arrow-back" label="Back" onPress={() => router.back()} /> : null}
        <View style={{ flex: 1, minHeight: 46, justifyContent: 'center' }}>{words}</View>
      </View>
    </DarkTop>
  );
}

/** Title line of a dark top: small line above, big title, round buttons on the right, back arrow on inner screens. */
export function DarkTitle({ title, sub, onBack, right }: { title: string; sub?: string; onBack?: () => void; right?: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52 }}>
      {onBack ? <IconButton dark icon="arrow-back" label="Back" onPress={onBack} /> : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        {sub ? <Text style={{ fontFamily: fontBody, fontSize: 14, color: colors.heroText }}>{sub}</Text> : null}
        <Text numberOfLines={1} style={{ fontFamily: fontHead, fontSize: onBack ? 22 : 28, letterSpacing: -0.6, color: '#FFFFFF' }}>{title}</Text>
      </View>
      {right}
    </View>
  );
}

export function IconButton({ icon, label, onPress, dark, dot, size = 46 }: { icon: IconName; label: string; onPress: () => void; dark?: boolean; dot?: boolean; size?: number }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={6}
      style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: dark ? onDark.fill : colors.card, borderWidth: dark ? 0 : 1, borderColor: colors.line }}>
      <Ionicons name={icon} size={21} color={dark ? '#FFFFFF' : colors.text} />
      {dot ? <View style={{ position: 'absolute', top: 10, right: 11, width: 10, height: 10, borderRadius: 5, backgroundColor: dark ? colors.highlight : colors.warning, borderWidth: 2, borderColor: dark ? colors.main : colors.card }} /> : null}
    </Pressable>
  );
}

/** A row of up to four round shortcuts with a word below each. */
export function Shortcuts({ items }: { items: { icon: IconName; label: string; onPress: () => void; main?: boolean; warn?: boolean }[] }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      {items.map((x) => (
        <Pressable key={x.label} accessibilityRole="button" onPress={x.onPress} style={{ flex: 1, alignItems: 'center', gap: 7 }}>
          <View style={{ width: 58, height: 58, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: x.main ? colors.highlight : x.warn ? colors.warningSoft : colors.card, borderWidth: x.main || x.warn ? 0 : 1, borderColor: colors.line }}>
            <Ionicons name={x.icon} size={24} color={x.warn ? colors.warning : colors.main} />
          </View>
          <Text style={{ fontFamily: fontSemi, fontSize: 12.5, color: colors.text, textAlign: 'center' }}>{x.label}</Text>
        </Pressable>
      ))}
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
      <Pressable accessibilityLabel="Close" onPress={onClose} style={{ flex: 1, backgroundColor: 'rgba(8,24,21,0.55)' }} />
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
export function SmallButton({ label, onPress, kind = 'main', icon, busy, disabled }: { label: string; onPress: () => void; kind?: 'main' | 'lime' | 'quiet' | 'dark'; icon?: IconName; busy?: boolean; disabled?: boolean }) {
  const [bg, fg] = disabled ? [colors.disabled, colors.textSecondary] : { main: [colors.main, '#FFFFFF'], lime: [colors.highlight, colors.main], quiet: [colors.quiet, colors.text], dark: [onDark.fill, '#FFFFFF'] }[kind];
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!disabled || !!busy }} disabled={disabled || busy} onPress={onPress}
      style={{ minHeight: 44, minWidth: 44, paddingHorizontal: label ? 15 : 0, borderRadius: 15, backgroundColor: bg, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
      {busy ? <ActivityIndicator color={fg} size="small" /> : <>{icon ? <Ionicons name={icon} size={17} color={fg} /> : null}{label ? <Text style={{ fontFamily: fontSemi, fontSize: 14.5, color: fg }}>{label}</Text> : null}</>}
    </Pressable>
  );
}

export function Tick({ on }: { on: boolean }) {
  return (
    <View style={{ width: 26, height: 26, borderRadius: 9, borderWidth: 2, alignItems: 'center', justifyContent: 'center', borderColor: on ? colors.main : '#B7C4BF', backgroundColor: on ? colors.main : 'transparent' }}>
      {on ? <Ionicons name="checkmark" size={16} color={colors.highlight} /> : null}
    </View>
  );
}

const two = (n: number) => String(n).padStart(2, '0');

/** The day at every hotel, hour by hour, on dark green: who is there, who is on the roster, how many are needed. */
export function CoverageBars({ hours, nowHour, height = 110 }: { hours: ControlHour[]; nowHour: number | null; height?: number }) {
  const [at, setAt] = useState<number | null>(null);
  const max = Math.max(1, ...hours.map((x) => Math.max(x.needed, x.planned, x.here ?? 0)));
  const px = (n: number) => Math.round((n / max) * (height - 4));
  const shown = hours[at ?? nowHour ?? 12];
  return (
    <View>
      <View style={{ flexDirection: 'row', height, alignItems: 'flex-end' }}>
        {hours.map((x, i) => {
          const on = (at ?? nowHour) === i;
          return (
            <Pressable key={x.h} accessibilityRole="button" accessibilityLabel={`${two(x.h)}:00, ${x.here ?? 0} there, ${x.planned} on the roster, ${x.needed} needed`} onPress={() => setAt(at === i ? null : i)}
              style={{ flex: 1, height, justifyContent: 'flex-end', backgroundColor: on ? onDark.fill : 'transparent', borderRadius: 6 }}>
              <View style={{ position: 'absolute', left: 1.5, right: 1.5, bottom: 0, height: px(x.planned), backgroundColor: onDark.teal, borderTopLeftRadius: 4, borderTopRightRadius: 4 }} />
              {x.here ? <View style={{ position: 'absolute', left: 1.5, right: 1.5, bottom: 0, height: px(x.here), backgroundColor: colors.highlight, borderTopLeftRadius: 4, borderTopRightRadius: 4 }} /> : null}
              {x.needed ? <View style={{ position: 'absolute', left: 0, right: 0, bottom: px(x.needed) + 1, height: 2, backgroundColor: '#FFFFFF' }} /> : null}
            </Pressable>
          );
        })}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6, borderTopWidth: 1, borderTopColor: onDark.line, paddingTop: 5 }}>
        {['00:00', '06:00', '12:00', '18:00', '24:00'].map((x) => <Text key={x} style={p.axis}>{x}</Text>)}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4, marginTop: 8 }}>
        <Key color={colors.highlight} text={`There ${shown?.here ?? '–'}`} />
        <Key color={onDark.teal} text={`Roster ${shown?.planned ?? 0}`} />
        <Key line text={`Needed ${shown?.needed ?? 0}`} />
        <Text style={[p.axis, { marginLeft: 'auto', fontSize: 13 }]}>{shown ? (at === null && nowHour !== null ? 'Now' : `At ${two(shown.h)}:00`) : ''}</Text>
      </View>
    </View>
  );
}

function Key({ color, text, line }: { color?: string; text: string; line?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={line ? { width: 12, height: 2, backgroundColor: '#FFFFFF' } : { width: 10, height: 10, borderRadius: 3, backgroundColor: color }} />
      <Text style={{ fontFamily: fontSemi, fontSize: 13, color: '#FFFFFF' }}>{text}</Text>
    </View>
  );
}

const p = StyleSheet.create({
  screen: { paddingHorizontal: 20, backgroundColor: colors.background, flexGrow: 1 },
  title: { fontFamily: fontHead, fontSize: 28, letterSpacing: -0.6, color: '#FFFFFF' },
  top: { backgroundColor: colors.main, borderBottomLeftRadius: 34, borderBottomRightRadius: 34, paddingHorizontal: 20, paddingBottom: 22 },
  axis: { fontFamily: fontBody, fontSize: 11.5, color: colors.heroText },
});
