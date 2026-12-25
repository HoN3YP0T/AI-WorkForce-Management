import type { ControlHour } from '@workforce/api';
import { colors, hotelScene, skies, skyAt, skyline, skylineEdge } from '@workforce/tokens';
import { useMemo, useState, type ReactNode } from 'react';
import { Pressable, StatusBar, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';
import { fontBody, fontSemi } from './fonts';

/** Lines, quiet fills and warnings on the main colour. */
export const onDark = { line: 'rgba(255,255,255,0.24)', fill: colors.onSky, button: 'rgba(255,255,255,0.18)', soft: colors.axis, warn: '#FFE08A' } as const;

const gradient = (stops: string) => ({ backgroundImage: `linear-gradient(180deg, ${stops})` }) as unknown as ViewStyle;
const EDGE = skylineEdge(390, 26);

/**
 * Coloured top of a screen, up to the edges of the phone and behind the clock and battery, ending in a small skyline.
 * Pass `focused` (useIsFocused) so the phone's own icons turn white only while this screen shows.
 */
export function DarkTop({ children, focused = true, style }: { children: ReactNode; focused?: boolean; style?: ViewStyle }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[s.top, gradient(`${colors.main} 0%, ${colors.skyFlat} 100%`), { paddingTop: Math.max(36, insets.top + 14) }, style]}>
      {focused ? <StatusBar barStyle="light-content" /> : null}
      {children}
      <View pointerEvents="none" style={s.edge}>
        <Svg width="100%" height={26} viewBox="0 0 390 26" preserveAspectRatio="none"><Path d={EDGE} fill={colors.background} /></Svg>
      </View>
    </View>
  );
}

const two = (n: number) => String(n).padStart(2, '0');

/**
 * The day as a city: every hour is a tower, as tall as the number of people on the roster. Lit windows are people who
 * are there, open floors on top are empty places. Tap a tower for its numbers. Put it last in a `SkyTop`.
 */
export function SkylineChart({ hours, nowHour, height = 150 }: { hours: ControlHour[]; nowHour: number | null; height?: number }) {
  const [at, setAt] = useState<number | null>(null);
  const W = 390;
  const c = useMemo(() => skyline(hours, nowHour, W, height), [hours, nowHour, height]);
  const on = at ?? nowHour ?? 12;
  const shown = hours[on];
  const tower = at === null ? null : c.towers[at];
  return (
    <View style={{ marginHorizontal: -20 }}>
      <View style={{ aspectRatio: W / height }}>
        <Svg width="100%" height="100%" viewBox={`0 0 ${W} ${height}`}>
          {tower ? <Path d={`M${tower.x} 0h${tower.w}v${height}h${-tower.w}z`} fill="rgba(255,255,255,0.22)" /> : null}
          <Path d={c.later} fill={colors.towerLater} />
          <Path d={c.laterDark} fill={colors.winLater} />
          <Path d={c.past} fill={colors.tower} />
          <Path d={c.dark} fill={colors.winOff} />
          <Path d={c.lit} fill={colors.win} />
          <Path d={c.now} fill={colors.now} />
          <Path d={c.nowDark} fill={colors.nowOff} />
          <Path d={c.nowLit} fill={colors.nowWin} />
          <Path d={c.open} fill="rgba(255,255,255,0.12)" stroke="#FFFFFF" strokeWidth={1} strokeDasharray="2 1.5" />
        </Svg>
        <View style={[StyleSheet.absoluteFill, { flexDirection: 'row' }]}>
          {hours.map((x, i) => (
            <Pressable key={x.h} style={{ flex: 1 }} accessibilityRole="button" onPress={() => setAt(at === i ? null : i)}
              accessibilityLabel={`${two(x.h)}:00, ${x.here ?? 0} there, ${x.planned} on the roster, ${x.needed} needed`} />
          ))}
        </View>
      </View>
      <View style={s.street}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          {['00:00', '06:00', '12:00', '18:00', '24:00'].map((x) => <Text key={x} style={s.axis}>{x}</Text>)}
        </View>
        {shown ? (
          <Text style={s.read}>
            <Text style={{ color: at === null && nowHour !== null ? colors.nowText : '#FFFFFF' }}>{at === null && nowHour !== null ? 'Now  ' : `${two(shown.h)}:00  `}</Text>
            {shown.here === null ? '' : `${shown.here} there, `}{`${shown.planned} on the roster, ${shown.needed} needed`}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/** Coloured top that ends in a drawing (SkylineChart), with nothing below it. */
export function SkyTop({ children, focused = true }: { children: ReactNode; focused?: boolean }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[s.top, gradient(`${colors.main} 0%, ${colors.skyMid} 55%, ${colors.skyLow} 100%`), { paddingTop: Math.max(36, insets.top + 14), paddingBottom: 0 }]}>
      {focused ? <StatusBar barStyle="light-content" /> : null}
      {children}
    </View>
  );
}

/**
 * Top of the staff app: the sky at the hour the shift starts, over the hotel. `lights` (0 to 1) is how much of the
 * shift is done; the hotel's windows come on as it goes.
 */
export function ShiftSky({ children, hour, lights, focused = true, scene = 210 }: { children: ReactNode; hour: number; lights: number; focused?: boolean; scene?: number }) {
  const insets = useSafeAreaInsets();
  const kind = skyAt(hour);
  const c = skies[kind];
  const W = 390;
  // At night a good part of a hotel is lit anyway.
  const on = kind === 'night' || kind === 'evening' ? 0.4 + lights * 0.6 : lights;
  const d = useMemo(() => hotelScene(W, scene, on), [scene, on]);
  return (
    <View style={[s.top, { backgroundColor: c.sky[0], paddingTop: Math.max(36, insets.top + 14), paddingBottom: 0 }, gradient(`${c.sky[0]} 0%, ${c.sky[1]} 58%, ${c.sky[2]} 100%`)]}>
      {focused ? <StatusBar barStyle="light-content" /> : null}
      {children}
      <View pointerEvents="none" style={{ marginHorizontal: -20, marginTop: 2, aspectRatio: W / scene }}>
        <Svg width="100%" height="100%" viewBox={`0 0 ${W} ${scene}`}>
          {c.stars ? d.stars.map((x, i) => <Circle key={i} cx={x.x} cy={x.y} r={x.r} fill="#FFFFFF" opacity={0.8} />) : null}
          <Circle cx={d.orb.x} cy={d.orb.y} r={d.orb.r} fill={c.orb} />
          <Path d={d.back} fill={c.back} />
          <Path d={d.backDark} fill={c.backDark} />
          <Path d={d.backLit} fill={c.backLit} />
          <Path d={d.mast} fill={colors.accent} />
          <Path d={d.hotel} fill={c.hotel} />
          <Path d={d.side} fill={c.side} />
          <Path d={d.sign} fill={colors.accent} />
          <Path d={d.dark} fill={c.dark} />
          <Path d={d.lit} fill={c.lit} />
        </Svg>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  top: { backgroundColor: colors.main, paddingHorizontal: 20, paddingBottom: 44 },
  edge: { position: 'absolute', left: 0, right: 0, bottom: -0.5, height: 26 },
  street: { backgroundColor: colors.night, paddingHorizontal: 20, paddingTop: 7, paddingBottom: 12, gap: 6 },
  axis: { fontFamily: fontBody, fontSize: 12, color: colors.axis, width: 40, textAlign: 'center', marginHorizontal: -10 },
  read: { fontFamily: fontSemi, fontSize: 15, color: '#FFFFFF' },
});
