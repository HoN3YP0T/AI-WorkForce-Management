import { colors } from '@workforce/tokens';
import { useMemo, useRef, useState } from 'react';
import { PanResponder, View, type LayoutChangeEvent } from 'react-native';

type Point = { x: number; y: number };

/**
 * Sign with a finger. Drawn with plain views (no extra native library), saved
 * as a small SVG file with the request.
 */
export function SignaturePad({ strokes, onChange, height = 180 }: { strokes: Point[][]; onChange: (s: Point[][]) => void; height?: number }) {
  const [width, setWidth] = useState(0);
  const live = useRef<Point[][]>(strokes);
  live.current = strokes;

  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (e) => {
      const { locationX: x, locationY: y } = e.nativeEvent;
      onChange([...live.current, [{ x, y }]]);
    },
    onPanResponderMove: (e) => {
      const { locationX: x, locationY: y } = e.nativeEvent;
      const all = live.current;
      const last = all[all.length - 1];
      if (!last) return;
      const prev = last[last.length - 1]!;
      if (Math.hypot(x - prev.x, y - prev.y) < 3) return;
      onChange([...all.slice(0, -1), [...last, { x, y }]]);
    },
  }), [onChange]);

  return (
    <View
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      style={{ height, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1.5, borderColor: colors.line, overflow: 'hidden' }}
      {...pan.panHandlers}
    >
      <View pointerEvents="none" style={{ position: 'absolute', left: 20, right: 20, bottom: 40, borderBottomWidth: 1, borderColor: colors.line }} />
      {width > 0 && strokes.flatMap((stroke, si) => stroke.slice(1).map((p, i) => {
        const a = stroke[i]!;
        const len = Math.hypot(p.x - a.x, p.y - a.y);
        const angle = Math.atan2(p.y - a.y, p.x - a.x);
        return (
          <View key={`${si}-${i}`} pointerEvents="none" style={{
            position: 'absolute', left: (a.x + p.x) / 2 - len / 2, top: (a.y + p.y) / 2 - 1.5, width: len + 1.5, height: 3,
            borderRadius: 1.5, backgroundColor: colors.text, transform: [{ rotate: `${angle}rad` }],
          }} />
        );
      }))}
    </View>
  );
}

/** Enough ink to count as a signature (not a dot). */
export function hasSignature(strokes: Point[][]): boolean {
  let length = 0;
  for (const s of strokes) for (let i = 1; i < s.length; i++) length += Math.hypot(s[i]!.x - s[i - 1]!.x, s[i]!.y - s[i - 1]!.y);
  return length > 80;
}

/** The strokes as an SVG file. */
export function signatureSvg(strokes: Point[][], height = 180): string {
  const width = Math.max(200, ...strokes.flat().map((p) => p.x + 10));
  const paths = strokes.filter((s) => s.length > 1)
    .map((s) => `<path d="M${s.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L')}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(width)}" height="${height}" viewBox="0 0 ${Math.round(width)} ${height}">`
    + `<g fill="none" stroke="#10201C" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`;
}
