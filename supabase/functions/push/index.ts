// Supabase Edge Function "push": rings the phones. Called by the database when there are new alerts (push_wake).
// Secrets it needs: PUSH_KEY and FCM_SERVICE_ACCOUNT_JSON (docs/SETUP.md, Push alerts). Deploy it with --no-verify-jwt:
// it lets in only callers that know PUSH_KEY, and it answers with counts, never with names or texts.
import { sameKey, sendWaiting, type ServiceAccount, type Waiting } from './send.ts';

declare const Deno: { env: { get(name: string): string | undefined }; serve(handler: (req: Request) => Promise<Response>): void };

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/${fn}`, {
    method: 'POST', headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`${fn}: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return (res.status === 204 ? null : await res.json()) as T;
}

Deno.serve(async (req) => {
  const key = Deno.env.get('PUSH_KEY') ?? '', account = Deno.env.get('FCM_SERVICE_ACCOUNT_JSON') ?? '';
  if (key.length < 20 || !account) return answer(503, { error: 'PUSH_KEY (20 letters or more) and FCM_SERVICE_ACCOUNT_JSON are not set' });
  if (!sameKey(req.headers.get('x-push-key') ?? '', key)) return answer(401, { error: 'Not allowed' });
  try {
    const sent = await sendWaiting({
      claim: (limit) => rpc<Waiting[]>('push_claim', { p_limit: limit }),
      done: (ids, dead) => rpc<void>('push_done', { p_ids: ids, p_dead: dead }),
    }, JSON.parse(account) as ServiceAccount);
    if (sent.why) console.warn(sent.why);
    return answer(200, sent);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    return answer(500, { error: 'The alerts could not be sent; the next minute tries again' });
  }
});
