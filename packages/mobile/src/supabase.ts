import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppState } from 'react-native';

let client: SupabaseClient | null = null;

/** Gives up on a request after this long, so a stuck connection can never leave a screen loading forever. */
const REQUEST_TIMEOUT_MS = 15_000;

const timedFetch: typeof fetch = (input, init) => {
  const ctrl = new AbortController();
  const outer = init?.signal;
  if (outer) {
    if (outer.aborted) ctrl.abort();
    else outer.addEventListener('abort', () => ctrl.abort());
  }
  // Photo uploads (selfies, documents) can be slow on a weak signal, so they get longer.
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const timer = setTimeout(() => ctrl.abort(), url.includes('/storage/v1/') ? 120_000 : REQUEST_TIMEOUT_MS);
  return fetch(input, { ...init, signal: ctrl.signal }).finally(() => clearTimeout(timer));
};

/** One Supabase client per app. Access is decided by the database rules (RLS). */
export function supabase(): SupabaseClient {
  if (client) return client;
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error('Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY (see .env.example)');
  client = createClient(url, key, {
    auth: { storage: AsyncStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
    global: { fetch: timedFetch },
  });
  // The app usually starts already active, which fires no change event, so start refreshing the login now.
  if (AppState.currentState === 'active') client.auth.startAutoRefresh();
  // Refresh the login only while the app is open, to save battery and data.
  AppState.addEventListener('change', (s) => {
    if (s === 'active') client?.auth.startAutoRefresh();
    else client?.auth.stopAutoRefresh();
  });
  return client;
}
