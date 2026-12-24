import { colors, radius, size, space } from '@workforce/tokens';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react';
import {
  ActivityIndicator, Animated, Easing, PanResponder, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
  type ColorValue, type TextInputProps, type TextStyle, type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export const fontHead = 'Sora';
export const fontSemi = 'Sora_600';
export const fontBody = 'HankenGrotesk';

/** Space for the phone's status bar and its own buttons (Android draws the app behind them). */
export function usePagePadding(extraTop = 24, extraBottom = 24) {
  const insets = useSafeAreaInsets();
  return { paddingTop: Math.max(48, insets.top + extraTop), paddingBottom: insets.bottom + extraBottom };
}

export function Screen({ children, scroll = true }: { children: ReactNode; scroll?: boolean }) {
  const pad = usePagePadding(32);
  if (!scroll) return <View style={[s.screen, pad]}>{children}</View>;
  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={[s.screen, pad]} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  );
}

export function Title({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <View style={{ marginBottom: space.xl }}>
      {sub ? <T style={s.label2}>{sub}</T> : null}
      <T style={s.title}>{children}</T>
    </View>
  );
}

export function T({ children, style }: { children: ReactNode; style?: TextStyle | TextStyle[] }) {
  return <Text style={[s.text, style as TextStyle]}>{children}</Text>;
}

/**
 * Runs a screen's loading work, and tries once more if the first try fails or takes too long.
 * The first try after opening the app can stall while the login is being refreshed.
 */
export async function loadWithRetry<T>(work: () => Promise<T>, timeoutMs = 12_000): Promise<T> {
  const once = () => Promise.race([
    work(),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('This is taking too long. Check your internet and pull down to try again.')), timeoutMs)),
  ]);
  try {
    return await once();
  } catch {
    return await once();
  }
}

/** Fades a block in and lifts it a little when it first shows. Short, so it never slows anyone down. */
export function FadeIn({ children, delay = 0, style }: { children: ReactNode; delay?: number; style?: ViewStyle | ViewStyle[] }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration: 260, delay, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [v, delay]);
  return (
    <Animated.View style={[style as ViewStyle, { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }] }]}>
      {children}
    </Animated.View>
  );
}

export function Card({ children, dark, style, delay = 0 }: { children: ReactNode; dark?: boolean; style?: ViewStyle; delay?: number }) {
  return <FadeIn delay={delay} style={[s.card, dark ? { backgroundColor: colors.main, borderColor: colors.main } : {}, style ?? {}]}>{children}</FadeIn>;
}

/** Shrinks a little while pressed, so a tap feels like a tap. */
export function usePressScale() {
  const v = useRef(new Animated.Value(1)).current;
  const to = (x: number) => Animated.spring(v, { toValue: x, useNativeDriver: true, speed: 40, bounciness: 6 }).start();
  return { scale: v, onPressIn: () => to(0.96), onPressOut: () => to(1) };
}

type ButtonKind = 'main' | 'highlight' | 'quiet' | 'plain';
export function Button({ label, onPress, kind = 'main', disabled, busy }: { label: string; onPress: () => void; kind?: ButtonKind; disabled?: boolean; busy?: boolean }) {
  const bg = disabled ? colors.disabled : { main: colors.main, highlight: colors.highlight, quiet: colors.quiet, plain: colors.card }[kind];
  const fg = disabled ? colors.textSecondary : kind === 'main' ? '#FFFFFF' : colors.text;
  const press = usePressScale();
  return (
    <Animated.View style={{ transform: [{ scale: press.scale }] }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: !!disabled || !!busy }}
        disabled={disabled || busy}
        onPress={onPress}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        style={[s.button, { backgroundColor: bg }]}
      >
        {busy ? <ActivityIndicator color={fg} /> : <Text style={[s.buttonText, { color: fg }]}>{label}</Text>}
      </Pressable>
    </Animated.View>
  );
}

export function Input({ label, ...rest }: TextInputProps & { label: string }) {
  return (
    <View style={{ marginBottom: space.l }}>
      <T style={s.label}>{label}</T>
      <TextInput placeholderTextColor={colors.textSecondary} style={s.input} accessibilityLabel={label} {...rest} />
    </View>
  );
}

/** Problem messages use words and an icon-like prefix, never colour alone. */
export function Message({ error, ok }: { error?: string | null; ok?: string | null }) {
  if (error) return <T style={[s.msg, { color: colors.warning }]}>{'⚠ ' + error}</T>;
  if (ok) return <T style={[s.msg, { color: colors.main }]}>{'✓ ' + ok}</T>;
  return null;
}

export function Row({ label, value, warn }: { label: string; value: ReactNode; warn?: boolean }) {
  return (
    <View style={s.row}>
      <T style={{ color: colors.textSecondary, flex: 1 }}>{label}</T>
      <T style={[{ fontWeight: '600', textAlign: 'right', flexShrink: 1 }, warn ? { color: colors.warning } : {}]}>{value}</T>
    </View>
  );
}

export function Loading() {
  return (
    <View style={[s.screen, { alignItems: 'center', justifyContent: 'center', flex: 1 }]}>
      <ActivityIndicator color={colors.main} size="large" />
    </View>
  );
}

const s = StyleSheet.create({
  screen: { padding: 20, paddingTop: 56, backgroundColor: colors.background, flexGrow: 1 },
  title: { fontFamily: fontHead, fontSize: 30, color: colors.text, letterSpacing: -0.6, marginTop: 4 },
  label2: { fontSize: 12, fontWeight: '700', letterSpacing: 0.8, textTransform: 'uppercase', color: colors.textSecondary },
  text: { fontFamily: fontBody, fontSize: size.text, color: colors.text },
  card: { backgroundColor: colors.card, borderRadius: radius.card, padding: 18, marginBottom: space.l, borderWidth: 1, borderColor: colors.line },
  button: { minHeight: size.buttonMinHeight + 8, borderRadius: radius.button, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20, marginTop: space.s },
  buttonText: { fontFamily: fontSemi, fontSize: 16 },
  label: { fontSize: 14, color: colors.textSecondary, marginBottom: 6 },
  input: { minHeight: 54, backgroundColor: colors.card, borderRadius: 16, paddingHorizontal: 16, fontSize: 17, color: colors.text, borderWidth: 1.5, borderColor: colors.line },
  msg: { fontSize: 15, marginVertical: space.s },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: colors.line },
  listCard: { backgroundColor: colors.card, borderRadius: 24, borderWidth: 1, borderColor: colors.line, overflow: 'hidden', marginBottom: space.l },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 13, minHeight: 64, borderTopWidth: 1, borderTopColor: colors.quiet },
  listIcon: { width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  hero: { backgroundColor: colors.main, borderRadius: 28, padding: 20, marginBottom: space.l },
  glass: { backgroundColor: 'rgba(255,255,255,0.92)', borderColor: 'rgba(255,255,255,0.95)', elevation: 6, shadowColor: colors.main, shadowOpacity: 0.12, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } },
});

export type IconName = ComponentProps<typeof Ionicons>['name'];

function TabIcon({ name, focused }: { name: IconName; focused: boolean }) {
  const v = useRef(new Animated.Value(focused ? 1 : 0)).current;
  useEffect(() => {
    Animated.spring(v, { toValue: focused ? 1 : 0, useNativeDriver: true, speed: 18, bounciness: 8 }).start();
  }, [focused, v]);
  return (
    <View style={{ width: 58, height: 34, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={{ position: 'absolute', width: 58, height: 34, borderRadius: 17, backgroundColor: colors.main,
        opacity: v, transform: [{ scaleX: v.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }) }] }} />
      <Ionicons name={focused ? (name.replace('-outline', '') as IconName) : name} size={22} color={focused ? colors.highlight : colors.textSecondary} />
    </View>
  );
}

/**
 * Bottom tabs: a rounded white bar; the active tab's icon sits on a green pill in lime.
 * Pass the bottom inset so the bar sits above Android's own buttons, not behind them,
 * and an outline icon name for each tab (the active tab shows the filled one).
 */
export function tabOptions(bottomInset = 0, icons: Record<string, IconName> = {}) {
  return ({ route }: { route: { name: string } }) => ({
    headerShown: false,
    tabBarStyle: { backgroundColor: colors.card, height: 76 + bottomInset, borderTopWidth: 0, paddingTop: 10, paddingBottom: 8 + bottomInset,
      borderTopLeftRadius: 28, borderTopRightRadius: 28, position: 'absolute' as const, elevation: 16,
      shadowColor: colors.main, shadowOpacity: 0.1, shadowRadius: 20, shadowOffset: { width: 0, height: -6 } },
    tabBarActiveTintColor: colors.main,
    tabBarInactiveTintColor: colors.textSecondary,
    tabBarLabelStyle: { fontFamily: fontSemi, fontSize: 11, marginTop: 4 },
    tabBarAllowFontScaling: false,
    tabBarIcon: ({ focused }: { focused: boolean; color: ColorValue }) => (
      <TabIcon name={icons[route.name] ?? 'ellipse-outline'} focused={focused} />
    ),
    sceneStyle: { backgroundColor: colors.background, paddingBottom: 66 + bottomInset },
  });
}

/** Small round button for the header (alerts bell). */
export function RoundButton({ label, onPress, dot, glass }: { label: string; onPress: () => void; dot?: boolean; glass?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={[{ width: 52, height: 52, borderRadius: 26, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center',
        borderWidth: 1, borderColor: colors.line }, glass ? s.glass : null]}>
      <Ionicons name="notifications-outline" size={22} color={colors.text} />
      {dot ? <View style={{ position: 'absolute', top: 12, right: 14, width: 10, height: 10, borderRadius: 5, backgroundColor: colors.warning, borderWidth: 2, borderColor: colors.card }} /> : null}
    </Pressable>
  );
}

/** Small capitals label above a group. */
export function SectionLabel({ children, style }: { children: ReactNode; style?: TextStyle }) {
  return <T style={[s.label2, { marginBottom: 8, marginTop: 10 }, style ?? {}]}>{children}</T>;
}

export function Pill({ text, tone = 'quiet', icon }: { text: string; tone?: 'quiet' | 'lime' | 'green' | 'warn' | 'glass'; icon?: IconName }) {
  const [bg, fg] = { quiet: [colors.quiet, colors.text], lime: [colors.highlight, colors.main], green: [colors.main, colors.highlight],
    warn: [colors.warningSoft, colors.warning], glass: ['rgba(214,242,74,0.16)', colors.highlight] }[tone];
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 28, paddingHorizontal: 10, borderRadius: 14, backgroundColor: bg, alignSelf: 'flex-start' }}>
      {icon ? <Ionicons name={icon} size={14} color={fg} /> : null}
      <Text style={{ fontFamily: fontSemi, fontSize: 12, color: fg }}>{text}</Text>
    </View>
  );
}

/** A white rounded list; put ListRow items inside. */
export function ListCard({ children, delay = 0, style }: { children: ReactNode; delay?: number; style?: ViewStyle }) {
  return <FadeIn delay={delay} style={[s.listCard, style ?? {}]}>{children}</FadeIn>;
}

export function ListRow({ icon, label, note, value, tone, onPress, first, chevron = true, right }: {
  icon?: IconName; label: string; note?: string; value?: string; tone?: 'warn' | 'green'; onPress?: () => void; first?: boolean; chevron?: boolean; right?: ReactNode;
}) {
  const warn = tone === 'warn';
  const body = (
    <View style={[s.listRow, first ? { borderTopWidth: 0 } : null]}>
      {icon ? (
        <View style={[s.listIcon, { backgroundColor: warn ? colors.warningSoft : colors.tint }]}>
          <Ionicons name={icon} size={19} color={warn ? colors.warning : colors.main} />
        </View>
      ) : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontFamily: fontSemi, fontSize: 16, color: colors.text }}>{label}</Text>
        {note ? <Text style={{ fontFamily: fontBody, fontSize: 14, color: colors.textSecondary, marginTop: 2 }}>{note}</Text> : null}
      </View>
      {value ? <Text style={{ fontFamily: fontSemi, fontSize: 14, color: warn ? colors.warning : colors.main }}>{value}</Text> : null}
      {right}
      {onPress && chevron ? <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} /> : null}
    </View>
  );
  if (!onPress) return body;
  return <Pressable accessibilityRole="button" onPress={onPress} android_ripple={{ color: colors.quiet }}>{body}</Pressable>;
}

/** Green summary card used at the top of Pay, Week and Ops screens. */
export function Hero({ children, style, delay = 0 }: { children: ReactNode; style?: ViewStyle; delay?: number }) {
  return <FadeIn delay={delay} style={[s.hero, style ?? {}]}>{children}</FadeIn>;
}

/**
 * Slide the lime knob to the end to confirm (clock in or clock out). Screen readers get a
 * plain button instead, since sliding is hard without sight.
 */
export function SlideButton({ label, onDone, reverse, disabled }: { label: string; onDone: () => void; reverse?: boolean; disabled?: boolean }) {
  const x = useRef(new Animated.Value(0)).current;
  const width = useRef(0);
  const KNOB = 52, PAD = 6;
  const max = () => Math.max(0, width.current - KNOB - PAD * 2);
  const nudge = useRef(new Animated.Value(0)).current;
  // The pan handler is made once, so it reads the latest props through this ref.
  const latest = useRef({ onDone, disabled });
  latest.current = { onDone, disabled };
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(nudge, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(nudge, { toValue: 0, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [nudge]);
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => !latest.current.disabled && Math.abs(g.dx) > 4,
    onStartShouldSetPanResponder: () => !latest.current.disabled,
    onPanResponderMove: (_e, g) => x.setValue(Math.min(max(), Math.max(0, g.dx))),
    onPanResponderRelease: (_e, g) => {
      if (g.dx >= max() * 0.85) {
        Animated.timing(x, { toValue: max(), duration: 120, useNativeDriver: true }).start(() => {
          latest.current.onDone();
          setTimeout(() => x.setValue(0), 600);
        });
      } else {
        Animated.spring(x, { toValue: 0, useNativeDriver: true, bounciness: 10 }).start();
      }
    },
  })).current;
  const bg = reverse ? colors.highlight : colors.main;
  const fg = reverse ? colors.main : '#FFFFFF';
  const textOpacity = x.interpolate({ inputRange: [0, 120], outputRange: [1, 0.2], extrapolate: 'clamp' });
  return (
    <View
      accessible accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }}
      accessibilityActions={[{ name: 'activate' }]} onAccessibilityAction={() => !disabled && onDone()}
      onLayout={(e) => { width.current = e.nativeEvent.layout.width; }}
      style={{ height: KNOB + PAD * 2, borderRadius: 22, backgroundColor: disabled ? colors.disabled : bg, justifyContent: 'center', marginTop: 16 }}>
      <Animated.Text style={{ position: 'absolute', left: 0, right: 0, textAlign: 'center', paddingLeft: KNOB, fontFamily: fontSemi, fontSize: 16, color: fg, opacity: textOpacity }}>
        {label}
      </Animated.Text>
      <Animated.View {...pan.panHandlers}
        style={{ position: 'absolute', left: PAD, width: KNOB, height: KNOB, borderRadius: 16, backgroundColor: reverse ? colors.main : colors.highlight,
          alignItems: 'center', justifyContent: 'center',
          transform: [{ translateX: Animated.add(x, nudge.interpolate({ inputRange: [0, 1], outputRange: [0, 6] })) }] }}>
        <Ionicons name="arrow-forward" size={24} color={reverse ? colors.highlight : colors.main} />
      </Animated.View>
    </View>
  );
}

/** Initials in a rounded square, for staff photos we do not have. */
export function Avatar({ name, size: sz = 44, light }: { name: string; size?: number; light?: boolean }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
  return (
    <View style={{ width: sz, height: sz, borderRadius: sz / 2, backgroundColor: light ? colors.tint : colors.main, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ fontFamily: fontHead, fontSize: sz * 0.36, color: light ? colors.main : colors.highlight }}>{initials}</Text>
    </View>
  );
}

/** A drawn street map behind the Today card: a picture, not a live map. */
export function MapArt({ height }: { height: number }) {
  const road = (top: number, rot: number, w: number, c = '#FFFFFF') => (
    <View style={{ position: 'absolute', left: -80, right: -80, top, height: w, backgroundColor: c, transform: [{ rotate: `${rot}deg` }] }} />
  );
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(pulse, { toValue: 1, duration: 1800, easing: Easing.out(Easing.quad), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  return (
    <View style={{ height, backgroundColor: '#DCE7E3', overflow: 'hidden' }} importantForAccessibility="no-hide-descendants">
      <View style={{ position: 'absolute', width: 520, height: 300, borderRadius: 260, left: -140, top: height - 110, backgroundColor: '#B9D6CE' }} />
      {road(height * 0.3, -8, 14)}
      {road(height * 0.62, -5, 7)}
      {road(height * 0.15, 38, 5, '#F1F6F4')}
      <View style={{ position: 'absolute', top: -40, bottom: -40, left: 120, width: 11, backgroundColor: '#FFFFFF', transform: [{ rotate: '12deg' }] }} />
      <View style={{ position: 'absolute', top: -40, bottom: -40, left: 290, width: 8, backgroundColor: '#FFFFFF', transform: [{ rotate: '6deg' }] }} />
      {([[30, 0.42, 44, 54], [200, 0.38, 60, 40], [320, 0.2, 50, 36], [230, 0.7, 40, 30]] as const).map(([l, t, w, h], i) => (
        <View key={i} style={{ position: 'absolute', left: l, top: height * t, width: w, height: h, borderRadius: 6, backgroundColor: '#CFDDD8' }} />
      ))}
      <View style={{ position: 'absolute', left: '58%', top: height * 0.42, alignItems: 'center' }}>
        <Animated.View style={{ position: 'absolute', top: -6, width: 44, height: 44, borderRadius: 22, backgroundColor: colors.main,
          opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0] }), transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.6, 2] }) }] }} />
        <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: colors.main, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: '#FFFFFF' }}>
          <Ionicons name="business" size={16} color={colors.highlight} />
        </View>
      </View>
    </View>
  );
}
