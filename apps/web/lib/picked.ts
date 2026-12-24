'use client';
// Staff picked on the Staff page and carried to another page. Up to 1,000 ids are too long for a web address.
const KEY = 'workforce.picked';

export function savePicked(ids: string[]) {
  sessionStorage.setItem(KEY, JSON.stringify(ids));
}

export function loadPicked(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const v: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
}
