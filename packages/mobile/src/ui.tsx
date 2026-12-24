import { colors, hueFor, hues, radius, size, skylineEdge, space, type Hue } from '@workforce/tokens';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react';
import {
  ActivityIndicator, Animated, Easing, PanResponder, Pressable, StyleSheet, Text, TextInput, View,
  type ColorValue, type TextInputProps, type TextStyle, type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { fontBody, fontHead, fontSemi } from './fonts';


/** Space for the phone's status bar and its own buttons (Android draws the app behind them). */
export function usePagePadding(extraTop = 24, extraBottom = 24) {
  const insets = useSafeAreaInsets();
  return { paddingTop: Math.max(48, insets.top + extraTop), paddingBottom: insets.bottom + extraBottom };
}

export function T({ children, style }: { children: ReactNode; style?: TextStyle | TextStyle[] }) {
  // Android draws a fake bold for a custom font, so a weight picks the real bold file instead.
  const { fontWeight, ...rest } = StyleSheet.flatten(style) ?? {};
  return <Text style={[s.text, fontWeight ? { fontFamily: fontSemi } : null, rest]}>{children}</Text>;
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

const FAINT = skylineEdge(350, 34);
/** The city, very faint, along the bottom of a blue card. */
function CardCity() {
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 34 }}>
      <Svg width="100%" height={34} viewBox="0 0 350 34" preserveAspectRatio="none"><Path d={FAINT} fill="rgba(255,255,255,0.13)" /></Svg>
    </View>
  );
}

export function Card({ children, dark, style, delay = 0 }: { children: ReactNode; dark?: boolean; style?: ViewStyle; delay?: number }) {
  return <FadeIn delay={delay} style={[s.card, dark ? { backgroundColor: colors.main, borderColor: colors.main, overflow: 'hidden', paddingBottom: 26 } : {}, style ?? {}]}>{dark ? <CardCity /> : null}{children}</FadeIn>;
}

/** Shrinks a little while pressed, so a tap feels like a tap. */
export function usePressScale() {
  const v = useRef(new Animated.Value(1)).current;
  const to = (x: number) => Animated.spring(v, { toValue: x, useNativeDriver: true, speed: 40, bounciness: 6 }).start();
  return { scale: v, onPressIn: () => to(0.96), onPressOut: () => to(1) };
}

type ButtonKind = 'main' | 'done' | 'accent' | 'quiet' | 'plain';
export function Button({ label, onPress, kind = 'main', disabled, busy }: { label: string; onPress: () => void; kind?: ButtonKind; disabled?: boolean; busy?: boolean }) {
  const bg = disabled ? colors.disabled : { main: colors.main, done: colors.goodSoft, accent: colors.accentStrong, quiet: colors.quiet, plain: colors.card }[kind];
  const fg = disabled ? colors.textSecondary : kind === 'main' || kind === 'accent' ? '#FFFFFF' : kind === 'done' ? colors.good : colors.text;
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
        style={[s.button, { backgroundColor: bg }, kind === 'plain' && !disabled ? { borderWidth: 1.5, borderColor: colors.line } : null]}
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
  if (ok) return <T style={[s.msg, { color: colors.good }]}>{'✓ ' + ok}</T>;
  return null;
}

export function Row({ label, value, warn }: { label: string; value: ReactNode; warn?: boolean }) {
  return (
    <View style={s.row}>
      <T style={{ color: colors.textSecondary, flexGrow: 1, flexShrink: 0, maxWidth: '58%' }}>{label}</T>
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
  label2: { fontFamily: fontHead, fontSize: 20, letterSpacing: -0.4, color: colors.text },
  text: { fontFamily: fontBody, fontSize: size.text, color: colors.text },
  card: { backgroundColor: colors.card, borderRadius: radius.card, padding: 18, marginBottom: space.l, borderWidth: 1, borderColor: colors.line },
  button: { minHeight: size.buttonMinHeight + 8, borderRadius: radius.button, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20, marginTop: space.s },
  buttonText: { fontFamily: fontSemi, fontSize: 17 },
  label: { fontSize: 14, color: colors.textSecondary, marginBottom: 6 },
  input: { minHeight: 54, backgroundColor: colors.card, borderRadius: 16, paddingHorizontal: 16, fontSize: 17, color: colors.text, borderWidth: 1.5, borderColor: colors.line },
  msg: { fontSize: 15, marginVertical: space.s },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: colors.line },
  listCard: { backgroundColor: colors.card, borderRadius: 24, borderWidth: 1, borderColor: colors.line, overflow: 'hidden', marginBottom: space.l },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 13, minHeight: 64, borderTopWidth: 1, borderTopColor: colors.quiet },
  listIcon: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  hero: { backgroundColor: colors.main, borderRadius: 28, padding: 20, paddingBottom: 28, overflow: 'hidden', marginBottom: space.l },
});

export type IconName = ComponentProps<typeof Ionicons>['name'];

function TabIcon({ name, focused }: { name: IconName; focused: boolean }) {
  const v = useRef(new Animated.Value(focused ? 1 : 0)).current;
  useEffect(() => {
    Animated.spring(v, { toValue: focused ? 1 : 0, useNativeDriver: true, speed: 18, bounciness: 8 }).start();
  }, [focused, v]);
  return (
    <View style={{ width: 58, height: 34, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={{ position: 'absolute', width: 58, height: 34, borderRadius: 17, backgroundColor: colors.tint,
        opacity: v, transform: [{ scaleX: v.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }) }] }} />
      <Ionicons name={focused ? (name.replace('-outline', '') as IconName) : name} size={22} color={focused ? colors.main : colors.textSecondary} />
    </View>
  );
}

/**
 * Bottom tabs: a white bar; the active tab's icon is filled, blue on soft blue.
 * Pass the bottom inset so the bar sits above Android's own buttons, not behind them,
 * and an outline icon name for each tab (the active tab shows the filled one).
 */
export function tabOptions(bottomInset = 0, icons: Record<string, IconName> = {}) {
  return ({ route }: { route: { name: string } }) => ({
    headerShown: false,
    tabBarStyle: { backgroundColor: colors.card, height: 76 + bottomInset, borderTopWidth: 0, paddingTop: 10, paddingBottom: 8 + bottomInset,
      borderTopLeftRadius: 26, borderTopRightRadius: 26, position: 'absolute' as const, elevation: 16,
      shadowColor: colors.text, shadowOpacity: 0.09, shadowRadius: 20, shadowOffset: { width: 0, height: -6 } },
    tabBarActiveTintColor: colors.main,
    tabBarInactiveTintColor: colors.textSecondary,
    tabBarLabelStyle: { fontFamily: fontSemi, fontSize: 12, marginTop: 4 },
    tabBarAllowFontScaling: false,
    tabBarIcon: ({ focused }: { focused: boolean; color: ColorValue }) => (
      <TabIcon name={icons[route.name] ?? 'ellipse-outline'} focused={focused} />
    ),
    sceneStyle: { backgroundColor: colors.background, paddingBottom: 66 + bottomInset },
  });
}

/** Heading above a group. */
export function SectionLabel({ children, style }: { children: ReactNode; style?: TextStyle }) {
  return <T style={[s.label2, { marginBottom: 10, marginTop: 14 }, style ?? {}]}>{children}</T>;
}

export function Pill({ text, tone = 'quiet', icon }: { text: string; tone?: 'quiet' | 'light' | 'blue' | 'green' | 'sun' | 'warn' | 'glass'; icon?: IconName }) {
  const [bg, fg] = { quiet: [colors.quiet, colors.text], light: ['#FFFFFF', colors.main], blue: [colors.tint, colors.main],
    green: [colors.goodSoft, colors.good], sun: [colors.sunSoft, colors.sun], warn: [colors.warningSoft, colors.warning], glass: ['rgba(11,21,80,0.28)', '#FFFFFF'] }[tone];
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 28, paddingHorizontal: 10, borderRadius: 14, backgroundColor: bg, alignSelf: 'flex-start' }}>
      {icon ? <Ionicons name={icon} size={14} color={fg} /> : null}
      <Text style={{ fontFamily: fontSemi, fontSize: 13, color: fg }}>{text}</Text>
    </View>
  );
}

/** A white rounded list; put ListRow items inside. */
export function ListCard({ children, delay = 0, style }: { children: ReactNode; delay?: number; style?: ViewStyle }) {
  return <FadeIn delay={delay} style={[s.listCard, style ?? {}]}>{children}</FadeIn>;
}

/** Icons in a list take a colour by what they stand for, so a row is easy to find again. */
function iconHue(icon: string): Hue {
  if (/cash|card|wallet|pricetag|receipt|calculator/.test(icon)) return 'green';
  if (/flash|gift|ribbon|star|copy|sunny|document|folder|newspaper|book|reader|clipboard/.test(icon)) return 'sun';
  if (/pulse|business|home|language|people|person|id-|chat|call|mail|megaphone/.test(icon)) return 'violet';
  if (/alert|warning|close|trash|medical|bandage/.test(icon)) return 'coral';
  return 'blue';
}

export function ListRow({ icon, label, note, value, tone, onPress, first, chevron = true, right }: {
  icon?: IconName; label: string; note?: string; value?: string; tone?: 'warn' | 'green'; onPress?: () => void; first?: boolean; chevron?: boolean; right?: ReactNode;
}) {
  const warn = tone === 'warn';
  const hue = hues[warn ? 'coral' : iconHue(icon ?? '')];
  const body = (
    <View style={[s.listRow, first ? { borderTopWidth: 0 } : null]}>
      {icon ? (
        <View style={[s.listIcon, { backgroundColor: hue.soft }]}>
          <Ionicons name={icon} size={20} color={hue.ink} />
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

/** Blue summary card used at the top of Pay, Week and Ops screens. */
export function Hero({ children, style, delay = 0 }: { children: ReactNode; style?: ViewStyle; delay?: number }) {
  return <FadeIn delay={delay} style={[s.hero, style ?? {}]}><CardCity />{children}</FadeIn>;
}

/**
 * Slide the knob to the end to confirm (clock in or clock out). Screen readers get a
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
  const bg = reverse ? '#FFFFFF' : colors.main;
  const fg = reverse ? colors.text : '#FFFFFF';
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
        style={{ position: 'absolute', left: PAD, width: KNOB, height: KNOB, borderRadius: 16, backgroundColor: reverse ? colors.main : '#FFFFFF',
          alignItems: 'center', justifyContent: 'center',
          transform: [{ translateX: Animated.add(x, nudge.interpolate({ inputRange: [0, 1], outputRange: [0, 6] })) }] }}>
        <Ionicons name="arrow-forward" size={24} color={reverse ? '#FFFFFF' : colors.main} />
      </Animated.View>
    </View>
  );
}

/** Initials in a circle, for staff photos we do not have. The colour goes with the name. */
export function Avatar({ name, size: sz = 44 }: { name: string; size?: number }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
  const hue = hues[hueFor(name)];
  return (
    <View style={{ width: sz, height: sz, borderRadius: sz / 2, backgroundColor: hue.soft, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ fontFamily: fontSemi, fontSize: sz * 0.36, color: hue.ink }}>{initials}</Text>
    </View>
  );
}
