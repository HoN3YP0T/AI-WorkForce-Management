import { memo, useMemo } from 'react';
import { View } from 'react-native';
// The core encoder only: no canvas or file code, so it runs in React Native.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const QR = require('qrcode/lib/core/qrcode') as { create: (text: string, opts: { errorCorrectionLevel: string }) => { modules: { size: number; data: Uint8Array } } };

/** A QR code drawn with plain views, one row at a time. */
export const QrCode = memo(function QrCode({ value, size, color = '#0C1330' }: { value: string; size: number; color?: string }) {
  const rows = useMemo(() => {
    const m = QR.create(value, { errorCorrectionLevel: 'M' }).modules;
    const out: { start: number; len: number }[][] = [];
    for (let y = 0; y < m.size; y++) {
      const runs: { start: number; len: number }[] = [];
      let x = 0;
      while (x < m.size) {
        if (m.data[y * m.size + x]) {
          const start = x;
          while (x < m.size && m.data[y * m.size + x]) x++;
          runs.push({ start, len: x - start });
        } else x++;
      }
      out.push(runs);
    }
    return { n: m.size, out };
  }, [value]);
  const quiet = 2;
  const cell = size / (rows.n + quiet * 2);
  return (
    <View accessibilityRole="image" accessibilityLabel="Staff ID QR code" style={{ width: size, height: size, backgroundColor: '#FFFFFF' }}>
      {rows.out.map((runs, y) => runs.map((r) => (
        <View key={`${y}-${r.start}`} style={{ position: 'absolute', top: (y + quiet) * cell, left: (r.start + quiet) * cell, width: r.len * cell + 0.5, height: cell + 0.5, backgroundColor: color }} />
      )))}
    </View>
  );
});
