// Design tokens. The look is "City": a sky, a hotel skyline, warm white pages and soft colours that each mean one
// thing. The colours come in a few options, see palettes.ts.
import { DEFAULT_COLOR, isColor, palettes, type ColorName } from './palettes';

const asked = (globalThis as { workforceColor?: unknown }).workforceColor;
/** The option in use. Read once when the app opens, so every screen can use `colors` in its styles. */
export const color: ColorName = isColor(asked) ? asked : DEFAULT_COLOR;
export const { colors, skies } = palettes[color];

/** Soft background and strong ink, always used together. */
export type Hue = 'blue' | 'coral' | 'green' | 'sun' | 'violet';
export const hues: Record<Hue, { soft: string; ink: string }> = {
  blue: { soft: colors.tint, ink: colors.main },
  coral: { soft: colors.warningSoft, ink: colors.warning },
  green: { soft: colors.goodSoft, ink: colors.good },
  sun: { soft: colors.sunSoft, ink: colors.sun },
  violet: { soft: colors.violetSoft, ink: colors.violet },
};
const ORDER: Hue[] = ['blue', 'coral', 'green', 'sun', 'violet'];
/** The same name always gets the same colour, so a person is easy to spot again in another list. */
export function hueFor(name: string): Hue {
  let n = 0;
  for (const c of name) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return ORDER[n % ORDER.length]!;
}

export const radius = { card: 24, cardSmall: 18, button: 18, pill: 999 } as const;

export const size = {
  buttonMinHeight: 48,
  textMin: 14,
  text: 16,
  heading: 28,
  bigNumber: 40,
} as const;

export const space = { xs: 4, s: 8, m: 12, l: 16, xl: 24, xxl: 32 } as const;

export const fonts = {
  heading: 'Figtree',
  body: 'Figtree',
  // Other scripts use the matching Noto Sans font.
  byScript: {
    arabic: 'Noto Sans Arabic',
    devanagari: 'Noto Sans Devanagari',
  },
} as const;

export * from './palettes';
export * from './skyline';
