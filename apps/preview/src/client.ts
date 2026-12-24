// Stands in for lib/supabase.ts (website) and packages/mobile/src/supabase.ts (apps) in the preview build.
// It is the same Supabase client; only the wire is different: requests go to the copy inside the page.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

type Wire = { fetch: typeof fetch; session: unknown };
let client: SupabaseClient | null = null;

export function supabase(): SupabaseClient {
  if (client) return client;
  const wire = (window as unknown as { preview: Wire }).preview;
  const kept = new Map<string, string>(wire.session ? [['login', JSON.stringify(wire.session)]] : []);
  client = createClient('https://preview.invalid', 'preview', {
    auth: {
      storageKey: 'login', autoRefreshToken: false, persistSession: true, detectSessionInUrl: false,
      storage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); }, removeItem: (k) => { kept.delete(k); } },
    },
    global: { fetch: wire.fetch },
  });
  // A file's address is the picture itself here, not a link on a server.
  const storage = client.storage, from = storage.from.bind(storage);
  storage.from = (bucket: string) => {
    const api = from(bucket);
    api.createSignedUrl = (async (path: string) => {
      const res = await wire.fetch(`https://preview.invalid/storage/v1/object/sign/${bucket}/${encodeURIComponent(path)}`, { method: 'POST', headers: { authorization: `Bearer ${(await client!.auth.getSession()).data.session?.access_token}` } });
      const body = (await res.json()) as { signedURL?: string; message?: string };
      return body.signedURL ? { data: { signedUrl: body.signedURL }, error: null } : { data: null, error: Object.assign(new Error(body.message), { name: 'StorageApiError' }) };
    }) as typeof api.createSignedUrl;
    return api;
  };
  return client;
}
