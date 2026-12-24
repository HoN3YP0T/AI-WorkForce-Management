import { en, type Strings } from './en';

export const LANGUAGES = [
  { code: 'en', name: 'English', rtl: false },
  { code: 'ar', name: 'العربية', rtl: true },
  { code: 'hi', name: 'हिन्दी', rtl: false },
  { code: 'ur', name: 'اردو', rtl: true },
  { code: 'ne', name: 'नेपाली', rtl: false },
  { code: 'tl', name: 'Tagalog', rtl: false },
] as const;
export type LanguageCode = (typeof LANGUAGES)[number]['code'];

const tables: Partial<Record<LanguageCode, Strings>> = { en };

/** Words for a language. Falls back to English until Phase 5 adds the others. */
export function strings(code: string = 'en'): Strings {
  return tables[code as LanguageCode] ?? en;
}

export function isRtl(code: string): boolean {
  return LANGUAGES.some((l) => l.code === code && l.rtl);
}

export type { Strings };
