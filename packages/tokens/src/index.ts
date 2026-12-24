// Design tokens. The look is "City": a bright blue sky, a hotel skyline, warm white pages and
// soft colours that each mean one thing. Change a colour here and both apps follow.
export const colors = {
  background: '#FBFAF7',
  card: '#FFFFFF',
  text: '#0C1330',
  textSecondary: '#5A6078',
  main: '#1746FF',
  /** Marks and text that must stand out on blue. */
  highlight: '#FFFFFF',
  heroText: '#DCE6FF',
  /** Now, and things that need someone. `accent` is for shapes; `accentStrong` carries white words. */
  accent: '#FF5D3B',
  accentStrong: '#D93A16',
  warning: '#B5341A',
  warningSoft: '#FFE3DB',
  /** Done, full, paid. */
  good: '#0B6B42',
  goodSoft: '#D8F3E6',
  /** Take care, not urgent. */
  /** Came late, in charts. */
  late: '#5C7FFF',
  sun: '#7A4F00',
  sunSoft: '#FFEFC9',
  violet: '#5B2DB3',
  violetSoft: '#EADFFF',
  tint: '#DCE6FF',
  quiet: '#EEF1FA',
  disabled: '#DDE1EE',
  line: '#ECE8E0',
  night: '#0B1550',
} as const;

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

export * from './skyline';
