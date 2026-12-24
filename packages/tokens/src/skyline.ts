// Drawings used on the website and in both apps. Pure geometry: SVG path strings, no colours and no React,
// so the browser and the phone draw the same city.

/** Always the same answer for the same window, so lights do not jump when the screen refreshes. */
const spot = (a: number, b: number) => ((a * 73 + b * 151 + a * b * 17) % 97) / 97;
const n1 = (n: number) => Math.round(n * 10) / 10;
const box = (x: number, y: number, w: number, h: number) => `M${n1(x)} ${n1(y)}h${n1(w)}v${n1(h)}h${n1(-w)}z`;

export type SkylineHour = { needed: number; planned: number; here: number | null };
export type Tower = { x: number; w: number; top: number; open: number };
export type Skyline = {
  /** One path per kind of tower. */
  past: string; now: string; later: string;
  /** Floors on top that nobody is planned for yet. */
  open: string;
  /** Windows: lit means a person is there. */
  lit: string; dark: string; nowLit: string; nowDark: string; laterDark: string;
  towers: Tower[];
};

/**
 * The day as a city: each hour is a tower, as tall as the number of people on the roster. Lit windows are the share
 * of them who are there. Open floors on top are places nobody is planned for.
 */
export function skyline(hours: SkylineHour[], nowHour: number | null, width: number, height: number): Skyline {
  const out: Skyline = { past: '', now: '', later: '', open: '', lit: '', dark: '', nowLit: '', nowDark: '', laterDark: '', towers: [] };
  const step = width / Math.max(1, hours.length);
  const gap = Math.max(1.5, Math.min(5, step * 0.12));
  const w = step - gap;
  const max = Math.max(1, ...hours.map((h) => Math.max(h.needed, h.planned)));
  const room = height - 12;
  const cols = w >= 26 ? 3 : 2;
  const cell = (w - gap) / cols;
  const floor = Math.max(7.5, Math.min(14, cell * 1.15));
  hours.forEach((h, i) => {
    const x = i * step + gap / 2;
    const tall = h.planned ? Math.max(4, (h.planned / max) * room) : 0;
    const top = height - tall;
    const missing = h.needed - h.planned;
    const open = missing > 0 ? Math.max(5, (missing / max) * room) : 0;
    const kind = i === nowHour ? 'now' : nowHour === null || h.here === null ? 'later' : 'past';
    out.towers.push({ x: i * step, w: step, top: top - open, open });
    if (tall) out[kind] += box(x, top, w, tall);
    if (open) out.open += box(x + 0.75, top - open, w - 1.5, open);
    // Lights: the right number of them, in a fixed scattered order.
    const cells: { x: number; y: number; s: number }[] = [];
    for (let r = 0; top + 5 + r * floor + floor * 0.55 < height - 3; r++) {
      for (let c = 0; c < cols; c++) cells.push({ x: x + gap / 2 + c * cell + cell * 0.2, y: top + 5 + r * floor, s: spot(i * 3 + c + 1, r + 1) });
    }
    const on = kind === 'later' ? 0 : Math.round(cells.length * Math.min(1, (h.here ?? 0) / Math.max(1, h.planned)));
    [...cells].sort((a, b) => a.s - b.s).forEach((c, k) => {
      const win = box(c.x, c.y, cell * 0.6, floor * 0.52);
      if (kind === 'later') out.laterDark += win;
      else if (kind === 'now') out[k < on ? 'nowLit' : 'nowDark'] += win;
      else out[k < on ? 'lit' : 'dark'] += win;
    });
  });
  return out;
}

/** A low, plain skyline: the edge between the blue top of a screen and the page below it. */
export function skylineEdge(width: number, height: number): string {
  const tops = [0.3, 0.62, 0.4, 0.86, 0.5, 0.28, 0.7, 0.46, 1, 0.58, 0.34, 0.76, 0.42, 0.24, 0.66, 0.9, 0.38, 0.54, 0.3, 0.8, 0.48, 0.26, 0.6, 0.36];
  const wide = [1, 0.7, 1.3, 0.6, 1, 1.4, 0.7, 1.1, 0.6, 0.9, 1.5, 0.7, 1, 1.3, 0.8, 0.6, 1.2, 0.9, 1.4, 0.7, 1, 1.2, 0.8, 1.3];
  const total = wide.reduce((a, b) => a + b, 0);
  let x = 0;
  let d = `M0 ${n1(height)}`;
  tops.forEach((t, i) => {
    const w = (wide[i]! / total) * width;
    const y = n1(height - t * height);
    d += `L${n1(x)} ${y}L${n1(x + w)} ${y}`;
    x += w;
  });
  return `${d}L${n1(width)} ${n1(height)}Z`;
}

export type Sky = 'morning' | 'day' | 'evening' | 'night';
/** What the sky looks like when a shift starts (hour 0 to 23, Dubai). */
export const skyAt = (hour: number): Sky => (hour >= 5 && hour < 10 ? 'morning' : hour >= 10 && hour < 16 ? 'day' : hour >= 16 && hour < 20 ? 'evening' : 'night');

export type SkyColors = { sky: [string, string, string]; back: string; hotel: string; side: string; lit: string; dark: string; backLit: string; backDark: string; orb: string; stars: boolean; light: boolean };
export const skies: Record<Sky, SkyColors> = {
  morning: { sky: ['#1746FF', '#3A74FF', '#FFC9A0'], back: '#7FA6FF', hotel: '#FFFFFF', side: '#DCE6FF', lit: '#FFB02E', dark: '#9DB8FF', backLit: '#FFE3B0', backDark: '#648FF5', orb: '#FFE9B8', stars: false, light: true },
  day: { sky: ['#1746FF', '#2E62FF', '#8DB8FF'], back: '#7FA6FF', hotel: '#FFFFFF', side: '#DCE6FF', lit: '#1746FF', dark: '#C3D3FF', backLit: '#DCE6FF', backDark: '#648FF5', orb: '#FFF1C2', stars: false, light: true },
  evening: { sky: ['#141C78', '#5A3FA8', '#FF8A66'], back: '#4A2F86', hotel: '#2A2F9E', side: '#1E2380', lit: '#FFD98A', dark: '#171C66', backLit: '#FFB98A', backDark: '#3A2470', orb: '#FFD0A0', stars: false, light: false },
  night: { sky: ['#0B1550', '#17278A', '#3B4CC4'], back: '#16246B', hotel: '#2A41AE', side: '#1D3090', lit: '#FFD98A', dark: '#13205F', backLit: '#FFD98A', backDark: '#0D1748', orb: '#FFE9B8', stars: true, light: false },
};

export type HotelScene = { back: string; hotel: string; side: string; sign: string; mast: string; lit: string; dark: string; backLit: string; backDark: string; stars: { x: number; y: number; r: number }[]; orb: { x: number; y: number; r: number } };
/**
 * The hotel of a shift, with the city behind it. `lights` (0 to 1) is the part of its windows that are lit:
 * on shift they come on as the hours go by.
 */
export function hotelScene(width: number, height: number, lights: number): HotelScene {
  const u = width / 552;
  const v = height / 232;
  const out: HotelScene = { back: '', hotel: '', side: '', sign: '', mast: '', lit: '', dark: '', backLit: '', backDark: '', stars: [], orb: { x: 440 * u, y: 42 * v, r: 20 * u } };
  const towers: [number, number, number][] = [[-4, 62, 84], [62, 44, 138], [110, 66, 104], [180, 42, 156], [372, 46, 128], [424, 64, 100], [494, 66, 134]];
  let k = 0;
  for (const [x, w, h] of towers) {
    out.back += box(x * u, height - h * v, w * u, h * v);
    for (let y = height - h * v + 13 * v; y < height - 9 * v; y += 19 * v) {
      for (let c = x + 8; c < x + w - 10; c += 15) {
        k++;
        out[(k * 37) % 11 < 3 ? 'backLit' : 'backDark'] += box(c * u, y, 7.5 * u, 9.5 * v);
      }
    }
  }
  const X = 232, W = 128, H = 188;
  const top = height - H * v;
  out.hotel = box(X * u, top, W * u, H * v);
  out.side = box((X + W - 26) * u, top, 26 * u, H * v);
  out.sign = box((X + 22) * u, top - 14 * v, 78 * u, 14 * v);
  out.mast = box((X + 60) * u, top - 40 * v, 3 * u, 26 * v);
  const win: { d: string; s: number }[] = [];
  let r = 0;
  for (let y = top + 14 * v; y < height - 12 * v; y += 19 * v) {
    for (let c = 0; c < 6; c++) win.push({ d: box((X + 10 + c * 15.6) * u, y, 8.5 * u, 10.5 * v), s: spot(c + 3, r + 2) });
    r++;
  }
  win.sort((a, b) => a.s - b.s).forEach((x, i) => { out[i < Math.round(win.length * lights) ? 'lit' : 'dark'] += x.d; });
  out.stars = [[36, 44], [108, 24], [176, 58], [330, 22], [404, 78], [84, 86], [506, 34], [262, 20], [524, 92], [470, 76]].map(([x, y], i) => ({ x: x! * u, y: y! * v, r: 1.1 + (i % 3) * 0.5 }));
  return out;
}
