'use client';
import { useMemo, useRef, useState } from 'react';

/** Above this many hotels, one hotel is found by typing. */
export const MANY_HOTELS = 8;

type Option = { id: string; name: string };

/** Choose a hotel. A few hotels are buttons; many hotels are a box to type in. */
export function HotelPick({ hotels, value, onChange, onAll }: {
  hotels: Option[]; value: string | null; onChange: (id: string) => void; onAll?: () => void;
}) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const box = useRef<HTMLInputElement>(null);
  const current = hotels.find((h) => h.id === value);
  const list = useMemo(() => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    return hotels.filter((h) => words.every((w) => h.name.toLowerCase().includes(w)));
  }, [hotels, text]);

  if (hotels.length <= MANY_HOTELS) {
    return (
      <div className="tabs" role="tablist">
        {onAll && <button role="tab" aria-selected={!value} className={value ? '' : 'on'} onClick={onAll}>All hotels</button>}
        {hotels.map((h) => (
          <button key={h.id} role="tab" aria-selected={h.id === value} className={h.id === value ? 'on' : ''} onClick={() => onChange(h.id)}>{h.name}</button>
        ))}
      </div>
    );
  }
  const choose = (h: Option | undefined) => {
    if (!h) return;
    setText('');
    setOpen(false);
    box.current?.blur();
    onChange(h.id);
  };
  return (
    <div className="tabs hotelpick">
      {onAll && <button className={value ? '' : 'on'} onClick={onAll}>All {hotels.length} hotels</button>}
      <div className="find">
        <input ref={box} role="combobox" aria-expanded={open} aria-controls="hotel-options" aria-label="Find a hotel"
          className={current && !open ? 'on' : ''} placeholder="Find a hotel" value={open ? text : current?.name ?? ''}
          onFocus={() => { setOpen(true); setText(''); setAt(0); }}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onChange={(e) => { setText(e.target.value); setAt(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setAt((x) => Math.min(x + 1, list.length - 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setAt((x) => Math.max(x - 1, 0)); }
            if (e.key === 'Enter') { e.preventDefault(); choose(list[at]); }
            if (e.key === 'Escape') box.current?.blur();
          }} />
        {open && (
          <ul id="hotel-options" role="listbox">
            {list.map((h, i) => (
              <li key={h.id} role="option" aria-selected={i === at} className={i === at ? 'at' : ''} onMouseDown={(e) => { e.preventDefault(); choose(h); }}>{h.name}</li>
            ))}
            {list.length === 0 && <li className="muted">No hotel with that name</li>}
          </ul>
        )}
      </div>
    </div>
  );
}
