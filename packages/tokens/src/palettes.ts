// The colour options. Each one changes the sky, the city and the main colour of the website and both apps; layout and
// features stay the same. The meanings never change: coral needs someone, green is done, yellow is take care.
// The website's side of the same options is apps/web/app/colors.css. Change both together.

export type ColorName = 'blue' | 'teal' | 'sunset' | 'gold';
/** What everybody sees until they pick another. Change this one word to change the program for good. */
export const DEFAULT_COLOR: ColorName = 'blue';
/** Name and a small sample of each: main colour, horizon, tower that is now. */
export const COLOR_OPTIONS: { value: ColorName; label: string; note: string; sample: [string, string, string] }[] = [
  { value: 'blue', label: 'Blue sky', note: 'A clear day over white towers.', sample: ['#1746FF', '#8DB8FF', '#FF5D3B'] },
  { value: 'teal', label: 'Gulf teal', note: 'The colour of the sea, calm on the eyes.', sample: ['#006C78', '#8FDCDD', '#FF5D3B'] },
  { value: 'sunset', label: 'Sunset', note: 'Purple to orange, dark towers with their lights on.', sample: ['#5426D6', '#FFA584', '#FFF0BF'] },
  { value: 'gold', label: 'Black and gold', note: 'Black buttons, a dark sky and golden windows.', sample: ['#1A1C26', '#B98A35', '#F5C451'] },
];
export const isColor = (v: unknown): v is ColorName => COLOR_OPTIONS.some((o) => o.value === v);

export type Sky = 'morning' | 'day' | 'evening' | 'night';
export type SkyColors = { sky: [string, string, string]; back: string; hotel: string; side: string; lit: string; dark: string; backLit: string; backDark: string; orb: string; stars: boolean; light: boolean };

const base = {
  background: '#FBFAF7',
  card: '#FFFFFF',
  text: '#0C1330',
  textSecondary: '#5A6078',
  main: '#1746FF',
  /** The sky below `main`: halfway down, at the horizon, and the end of a plain top without a city. */
  skyMid: '#2E62FF',
  skyLow: '#8DB8FF',
  skyFlat: '#2458FF',
  /** Marks and text that must stand out on the main colour. */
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
  /** Came late, in charts. */
  late: '#5C7FFF',
  /** Take care, not urgent. */
  sun: '#7A4F00',
  sunSoft: '#FFEFC9',
  /** Money. */
  violet: '#5B2DB3',
  violetSoft: '#EADFFF',
  tint: '#DCE6FF',
  quiet: '#EEF1FA',
  disabled: '#DDE1EE',
  line: '#ECE8E0',
  night: '#0B1550',
  /** A quiet box on the main colour, the dark behind a pop-up, and the hours below the city. */
  onSky: 'rgba(11,21,80,0.28)',
  shade: 'rgba(11,21,80,0.55)',
  axis: '#B9C6F5',
  /** The towers of the day: hours gone by, later and now, each with its windows. */
  tower: '#FFFFFF', win: '#1746FF', winOff: '#C9D6FF',
  towerLater: 'rgba(255,255,255,0.42)', winLater: 'rgba(23,70,255,0.34)',
  now: '#FF5D3B', nowWin: '#FFFFFF', nowOff: '#C93E1E', nowText: '#FF9C82',
};
export type Colors = typeof base;

const skyBlue: Record<Sky, SkyColors> = {
  morning: { sky: ['#1746FF', '#3A74FF', '#FFC9A0'], back: '#7FA6FF', hotel: '#FFFFFF', side: '#DCE6FF', lit: '#FFB02E', dark: '#9DB8FF', backLit: '#FFE3B0', backDark: '#648FF5', orb: '#FFE9B8', stars: false, light: true },
  day: { sky: ['#1746FF', '#2E62FF', '#8DB8FF'], back: '#7FA6FF', hotel: '#FFFFFF', side: '#DCE6FF', lit: '#1746FF', dark: '#C3D3FF', backLit: '#DCE6FF', backDark: '#648FF5', orb: '#FFF1C2', stars: false, light: true },
  evening: { sky: ['#141C78', '#5A3FA8', '#FF8A66'], back: '#4A2F86', hotel: '#2A2F9E', side: '#1E2380', lit: '#FFD98A', dark: '#171C66', backLit: '#FFB98A', backDark: '#3A2470', orb: '#FFD0A0', stars: false, light: false },
  night: { sky: ['#0B1550', '#17278A', '#3B4CC4'], back: '#16246B', hotel: '#2A41AE', side: '#1D3090', lit: '#FFD98A', dark: '#13205F', backLit: '#FFD98A', backDark: '#0D1748', orb: '#FFE9B8', stars: true, light: false },
};

export const palettes: Record<ColorName, { colors: Colors; skies: Record<Sky, SkyColors> }> = {
  blue: { colors: base, skies: skyBlue },
  teal: {
    colors: {
      ...base, main: '#006C78', skyMid: '#067E89', skyLow: '#8FDCDD', skyFlat: '#05757F', heroText: '#D2F3F3', late: '#0C97AB',
      good: '#3D6A0C', goodSoft: '#E4F2CE', tint: '#D3F0F1', quiet: '#EAF3F3', disabled: '#D8E4E5', night: '#06323A',
      onSky: 'rgba(4,42,50,0.32)', shade: 'rgba(4,42,50,0.55)', axis: '#A9D6D9',
      win: '#006C78', winOff: '#BFE5E6', winLater: 'rgba(0,108,120,0.34)',
    },
    skies: {
      morning: { ...skyBlue.morning, sky: ['#006C78', '#1C9AA3', '#FFD2A8'], back: '#74C3C7', side: '#D3F0F1', dark: '#9ED6D9', backDark: '#4FA9AF' },
      day: { ...skyBlue.day, sky: ['#006C78', '#067E89', '#8FDCDD'], back: '#6FC4C8', side: '#D3F0F1', lit: '#006C78', dark: '#BFE5E6', backLit: '#E0F7F7', backDark: '#46A5AC' },
      evening: { sky: ['#073B4C', '#2F6C78', '#FF9D6E'], back: '#1F5663', hotel: '#0F5A69', side: '#0A4552', lit: '#FFD98A', dark: '#08323D', backLit: '#FFC08F', backDark: '#174652', orb: '#FFD9A8', stars: false, light: false },
      night: { sky: ['#052831', '#0A4652', '#1F7F88'], back: '#0A3A45', hotel: '#13707C', side: '#0D5661', lit: '#FFD98A', dark: '#083842', backLit: '#FFD98A', backDark: '#062B33', orb: '#FFE9B8', stars: true, light: false },
    },
  },
  sunset: {
    colors: {
      ...base, main: '#5426D6', skyMid: '#9334C2', skyLow: '#FFA584', skyFlat: '#7A2DCB', heroText: '#EADFFF', late: '#8A63F2',
      violet: '#1D4FB8', violetSoft: '#DCE8FF', tint: '#EADFFF', quiet: '#F3EFFA', disabled: '#E2DCEE', night: '#1E0B52',
      onSky: 'rgba(30,11,82,0.30)', shade: 'rgba(30,11,82,0.55)', axis: '#CDBBF2',
      tower: '#2B1169', win: '#FFD37A', winOff: '#4C2D9B', towerLater: 'rgba(43,17,105,0.42)', winLater: 'rgba(255,255,255,0.20)',
      now: '#FFF0BF', nowWin: '#EE5A1C', nowOff: '#E6CF8E', nowText: '#FFE08A',
    },
    skies: {
      morning: { ...skyBlue.morning, sky: ['#5426D6', '#A255D6', '#FFC79C'], back: '#B08AF0', side: '#EADFFF', dark: '#C9B2F5', backLit: '#FFE9BD', backDark: '#9770E0' },
      day: { ...skyBlue.day, sky: ['#5426D6', '#8A3FD8', '#F2B4E0'], back: '#B48DF0', side: '#EADFFF', lit: '#5426D6', dark: '#D6C4FA', backLit: '#F6EFFF', backDark: '#9A70E2' },
      evening: { sky: ['#2A1178', '#8E2FBF', '#FF9466'], back: '#6A2A9E', hotel: '#3A1A8C', side: '#2B1169', lit: '#FFD37A', dark: '#210C58', backLit: '#FFC08F', backDark: '#551F86', orb: '#FFE0A8', stars: false, light: false },
      night: { sky: ['#170A45', '#2E1580', '#6A3BC0'], back: '#28126C', hotel: '#5230B8', side: '#3E2296', lit: '#FFD98A', dark: '#241062', backLit: '#FFD98A', backDark: '#1B0B4E', orb: '#FFE9B8', stars: true, light: false },
    },
  },
  gold: {
    colors: {
      ...base, text: '#16171D', textSecondary: '#5F5F68', main: '#1A1C26', skyMid: '#4A3D28', skyLow: '#C0913A', skyFlat: '#2B2D39', highlight: '#F5C451', heroText: '#E4DFD3', late: '#4C5570',
      tint: '#E9E7E1', quiet: '#F1EFEA', disabled: '#E1DED7', night: '#0D0E13',
      onSky: 'rgba(255,255,255,0.14)', shade: 'rgba(13,14,19,0.6)', axis: '#CFC7B4',
      tower: '#0F1016', win: '#F5C451', winOff: '#3A3324', towerLater: 'rgba(15,16,22,0.45)', winLater: 'rgba(245,196,81,0.30)',
      now: '#F5C451', nowWin: '#FFFFFF', nowOff: '#B9851B', nowText: '#F5C451',
    },
    skies: {
      morning: { sky: ['#1A1C26', '#5B4A33', '#F3C987'], back: '#8D7046', hotel: '#1A1C26', side: '#0F1016', lit: '#F5C451', dark: '#3A3324', backLit: '#FFE9B8', backDark: '#735A36', orb: '#FFE9B8', stars: false, light: false },
      day: { sky: ['#1A1C26', '#4A3D28', '#C0913A'], back: '#6E5630', hotel: '#14151C', side: '#0B0C11', lit: '#F5C451', dark: '#3A3324', backLit: '#F3D48A', backDark: '#574324', orb: '#FFF1C2', stars: false, light: false },
      evening: { sky: ['#121319', '#4B2F1B', '#E08A3A'], back: '#4A3220', hotel: '#1A1C26', side: '#0F1016', lit: '#F5C451', dark: '#33291C', backLit: '#FFC08F', backDark: '#392516', orb: '#FFD9A8', stars: false, light: false },
      night: { sky: ['#0B0C11', '#1A1C26', '#3C3A3B'], back: '#17181F', hotel: '#2C2E3A', side: '#20222C', lit: '#F5C451', dark: '#171820', backLit: '#F5C451', backDark: '#0F1015', orb: '#FFE9B8', stars: true, light: false },
    },
  },
};
