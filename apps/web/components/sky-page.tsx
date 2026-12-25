'use client';
import { useEffect, useState } from 'react';
import { hotelScene, palettes, skyAt } from '@workforce/tokens';
import { useAppearance } from '@/lib/appearance';

const W = 1100, H = 420;
const scene = hotelScene(W, H, 0.55);

/** Full page for logging in: the Dubai sky at this hour over the city, with the form in front. */
export function SkyPage({ children }: { children: React.ReactNode }) {
  // The server does not know the hour, so the first paint is always day.
  const [kind, setKind] = useState<ReturnType<typeof skyAt>>('day');
  useEffect(() => { setKind(skyAt(Number(new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', hour12: false }).slice(0, 2)))); }, []);
  const c = palettes[useAppearance().color].skies[kind];
  return (
    <div className="center sky" style={{ background: `linear-gradient(180deg, ${c.sky[0]} 0%, ${c.sky[1]} 58%, ${c.sky[2]} 100%)` }}>
      <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        {c.stars && scene.stars.map((x) => <circle key={x.x} cx={x.x} cy={x.y} r={x.r} fill="#fff" opacity="0.8" />)}
        <circle cx={scene.orb.x} cy={scene.orb.y} r={scene.orb.r} fill={c.orb} />
        <path d={scene.back} fill={c.back} /><path d={scene.backDark} fill={c.backDark} /><path d={scene.backLit} fill={c.backLit} />
        <path d={scene.mast} fill="#FF5D3B" /><path d={scene.hotel} fill={c.hotel} /><path d={scene.side} fill={c.side} /><path d={scene.sign} fill="#FF5D3B" />
        <path d={scene.dark} fill={c.dark} /><path d={scene.lit} fill={c.lit} />
      </svg>
      {children}
    </div>
  );
}
