// Design tokens from the approved screens in /design.
export const colors = {
  background: '#F3F6F5',
  card: '#FFFFFF',
  text: '#0F1F1B',
  textSecondary: '#52625D',
  main: '#0B3B36',
  highlight: '#D6F24A',
  warning: '#B23A16',
  // Supporting shades taken from the approved screens
  quiet: '#EEF2F0',
  disabled: '#D3DCD8',
  warningSoft: '#F6DCD3',
  line: '#E4EBE8',
  tint: '#EEF7C8',
  heroText: '#B9CEC9',
} as const;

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
  heading: 'Sora',
  body: 'Hanken Grotesk',
  // Other scripts use the matching Noto Sans font.
  byScript: {
    arabic: 'Noto Sans Arabic',
    devanagari: 'Noto Sans Devanagari',
  },
} as const;
