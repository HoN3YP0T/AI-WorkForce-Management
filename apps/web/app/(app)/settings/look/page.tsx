'use client';
import { COLOR_OPTIONS, palettes, type ColorName } from '@workforce/tokens';
import { SettingsTabs } from '@/components/settings-tabs';
import { LOOKS, THEMES, setColor, setLook, setTheme, useAppearance, type Look } from '@/lib/appearance';

/** A small drawing of each look, so the choice is easy to see. */
function Mini({ look }: { look: Look }) {
  return (
    <span className={`mini-look ${look}`} aria-hidden="true">
      <i className="m-side" />
      <i className="m-top" />
      <i className="m-hero" />
      <i className="m-a" />
      <i className="m-b" />
      <i className="m-needs" />
    </span>
  );
}

/** The sky and a few towers in the colours of an option. The coral or gold one is the hour now. */
function Sample({ color }: { color: ColorName }) {
  const c = palettes[color].colors;
  return (
    <span className="swatch color" aria-hidden="true" style={{ background: `linear-gradient(${c.main}, ${c.skyMid} 50%, ${c.skyLow})` }}>
      {[36, 58, 44, 70, 52, 30].map((h, i) => <i key={i} style={{ height: `${h}%`, background: i < 3 ? c.tower : i === 3 ? c.now : c.towerLater }} />)}
    </span>
  );
}

export default function LookPage() {
  const { look, color, theme } = useAppearance();
  return (
    <>
      <div className="head">
        <div>
          <h1>Settings</h1>
          <p>How Workforce Ops looks. Saved in this browser, so each computer or phone keeps its own choice.</p>
        </div>
      </div>
      <SettingsTabs />
      <div className="card">
        <h2>Colour</h2>
        <p className="muted">Only the colours change. Coral always means that something needs someone, green is done and yellow is take care.</p>
        <div className="choices" role="radiogroup" aria-label="Colour">
          {COLOR_OPTIONS.map((c) => (
            <button key={c.value} type="button" role="radio" aria-checked={color === c.value} className={`choice${color === c.value ? ' on' : ''}`} onClick={() => setColor(c.value)}>
              <Sample color={c.value} />
              <b>{c.label}</b>
              <span className="muted">{c.note}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="card">
        <h2>Look</h2>
        <p className="muted">Every page works the same in all three. Only the menu and layout change.</p>
        <div className="choices" role="radiogroup" aria-label="Look">
          {LOOKS.map((l) => (
            <button key={l.value} type="button" role="radio" aria-checked={look === l.value} className={`choice${look === l.value ? ' on' : ''}`} onClick={() => setLook(l.value)}>
              <Mini look={l.value} />
              <b>{l.label}</b>
              <span className="muted">{l.note}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="card">
        <h2>Light or dark</h2>
        <div className="choices" role="radiogroup" aria-label="Light or dark">
          {THEMES.map((t) => (
            <button key={t.value} type="button" role="radio" aria-checked={theme === t.value} className={`choice${theme === t.value ? ' on' : ''}`} onClick={() => setTheme(t.value)}>
              <span className={`swatch ${t.value}`} aria-hidden="true" />
              <b>{t.label}</b>
              <span className="muted">{t.note}</span>
            </button>
          ))}
        </div>
        <p className="muted small">The moon button next to your name switches between light and dark too.</p>
      </div>
    </>
  );
}
