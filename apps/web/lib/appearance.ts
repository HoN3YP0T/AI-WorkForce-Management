'use client';
import { useEffect, useState } from 'react';

// How the website looks. Kept in this browser only (each computer or phone keeps its own),
// so no database change is needed. All 3 looks to choose from in Settings, plus dark mode.
export type Look = 'side' | 'top' | 'workspace';
export type Theme = 'system' | 'light' | 'dark';

export const LOOKS: { value: Look; label: string; note: string }[] = [
  { value: 'side', label: 'Side menu', note: 'Menu on the left with icons.' },
  { value: 'top', label: 'Floating top menu', note: 'A pill menu across the top, like the apps.' },
  { value: 'workspace', label: 'Workspace', note: 'Menu in groups, with a Needs you panel on the right.' },
];
export const THEMES: { value: Theme; label: string; note: string }[] = [
  { value: 'system', label: 'Same as this device', note: 'Follows the light or dark setting of this computer or phone.' },
  { value: 'light', label: 'Light', note: 'Always light.' },
  { value: 'dark', label: 'Dark', note: 'Always dark, with the city lit up at night.' },
];

const LOOK_KEY = 'workforce.look';
const THEME_KEY = 'workforce.theme';
const EVENT = 'workforce-appearance';

function read<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key) as T | null;
    return v && allowed.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

export function currentLook(): Look { return read(LOOK_KEY, ['side', 'top', 'workspace'] as const, 'side'); }
export function currentTheme(): Theme { return read(THEME_KEY, ['system', 'light', 'dark'] as const, 'system'); }

function systemDark() {
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches;
}

/** Puts the choice on <html> as data-look and data-theme (light or dark). */
export function applyAppearance() {
  const root = document.documentElement;
  const theme = currentTheme();
  root.dataset.look = currentLook();
  root.dataset.theme = theme === 'dark' || (theme === 'system' && systemDark()) ? 'dark' : 'light';
  root.style.colorScheme = root.dataset.theme;
}

export function setLook(v: Look) {
  try { localStorage.setItem(LOOK_KEY, v); } catch {}
  applyAppearance();
  window.dispatchEvent(new Event(EVENT));
}

export function setTheme(v: Theme) {
  try { localStorage.setItem(THEME_KEY, v); } catch {}
  applyAppearance();
  window.dispatchEvent(new Event(EVENT));
}

/** The current choice, kept up to date when it changes here, in another tab or on the device. */
export function useAppearance() {
  const [state, setState] = useState<{ look: Look; theme: Theme; dark: boolean }>({ look: 'side', theme: 'system', dark: false });
  useEffect(() => {
    const sync = () => {
      applyAppearance();
      setState({ look: currentLook(), theme: currentTheme(), dark: document.documentElement.dataset.theme === 'dark' });
    };
    sync();
    const mq = matchMedia('(prefers-color-scheme: dark)');
    window.addEventListener(EVENT, sync);
    window.addEventListener('storage', sync);
    mq.addEventListener('change', sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener('storage', sync);
      mq.removeEventListener('change', sync);
    };
  }, []);
  return state;
}
