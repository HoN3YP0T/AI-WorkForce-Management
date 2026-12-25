// Sends the waiting alerts to the phones through Firebase Cloud Messaging (FCM HTTP v1).
// Plain TypeScript without Deno or Node parts, so supabase/tests/push.test.ts can run it against a made-up Firebase.

export type Waiting = {
  notification_id: string; token: string; app: 'employee' | 'admin'; kind: string; title: string; body: string;
  payload: Record<string, unknown> | null; channel: string; urgent: boolean; keep_seconds: number;
};
export type ServiceAccount = { project_id: string; client_email: string; private_key: string; token_uri?: string };
export type Store = { claim: (limit: number) => Promise<Waiting[]>; done: (ids: string[], dead: string[]) => Promise<void> };
export type Result = { alerts: number; phones: number; dead: number; failed: number; why?: string };

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const BATCH = 200;
/** Phones reached at the same time. */
const LANES = 25;

const b64url = (bytes: Uint8Array) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
};
const textBytes = (s: string) => new TextEncoder().encode(s);

/** Google's short-lived pass for this Firebase project, made from the service account. */
export async function googlePass(account: ServiceAccount, http: typeof fetch = fetch, now = Date.now()): Promise<{ token: string; until: number }> {
  const at = Math.floor(now / 1000), uri = account.token_uri ?? 'https://oauth2.googleapis.com/token';
  const head = b64url(textBytes(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claims = b64url(textBytes(JSON.stringify({ iss: account.client_email, scope: SCOPE, aud: uri, iat: at, exp: at + 3600 })));
  const der = Uint8Array.from(atob(account.private_key.replace(/-----[A-Z ]+-----|\s/g, '')), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sign = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, textBytes(`${head}.${claims}`)));
  const res = await http(uri, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claims}.${b64url(sign)}` }).toString(),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
  if (!res.ok || !body.access_token) throw new Error(`Google did not accept the service account (${res.status} ${body.error ?? ''})`.replace(' )', ')'));
  return { token: body.access_token, until: now + (body.expires_in ?? 3600) * 1000 - 60_000 };
}

/** What the phone gets. Only "data": expo-notifications draws the alert itself, so the app knows which screen to open. */
export function fcmMessage(w: Waiting) {
  return {
    message: {
      token: w.token,
      data: {
        title: w.title, message: w.body, channelId: w.channel,
        // The same alert sent twice replaces itself instead of showing twice.
        tag: w.notification_id,
        body: JSON.stringify({ id: w.notification_id, kind: w.kind, title: w.title, payload: w.payload ?? {} }),
      },
      android: { priority: w.channel === 'papers' ? 'NORMAL' : 'HIGH', ttl: `${w.keep_seconds}s` },
    },
  };
}

type Outcome = 'sent' | 'dead' | 'later';
async function ring(w: Waiting, project: string, pass: string, http: typeof fetch, api: string): Promise<{ outcome: Outcome; why?: string }> {
  try {
    const res = await http(`${api}/v1/projects/${project}/messages:send`, {
      method: 'POST', headers: { authorization: `Bearer ${pass}`, 'content-type': 'application/json' }, body: JSON.stringify(fcmMessage(w)),
    });
    if (res.ok) { await res.body?.cancel(); return { outcome: 'sent' }; }
    const body = (await res.json().catch(() => ({}))) as { error?: { message?: string; status?: string; details?: { errorCode?: string; fieldViolations?: { field?: string }[] }[] } };
    const details = body.error?.details ?? [], code = details.find((d) => d.errorCode)?.errorCode ?? body.error?.status ?? '';
    const badToken = code === 'INVALID_ARGUMENT' && details.some((d) => d.fieldViolations?.some((f) => f.field === 'message.token'));
    // The app was removed, the phone got a new address, or the address belongs to another Firebase project.
    if (code === 'UNREGISTERED' || code === 'SENDER_ID_MISMATCH' || badToken) return { outcome: 'dead' };
    return { outcome: 'later', why: `Firebase: ${res.status} ${code} ${body.error?.message ?? ''}`.trim() };
  } catch (e) {
    return { outcome: 'later', why: e instanceof Error ? e.message : String(e) };
  }
}

let kept: { project: string; token: string; until: number } | null = null;

/** Sends everything that is waiting. Alerts that Firebase could not take now stay waiting; the next minute tries them again. */
export async function sendWaiting(store: Store, account: ServiceAccount, o: { http?: typeof fetch; api?: string; stopAt?: number } = {}): Promise<Result> {
  const http = o.http ?? fetch, api = o.api ?? 'https://fcm.googleapis.com', stopAt = o.stopAt ?? Date.now() + 50_000;
  const out: Result = { alerts: 0, phones: 0, dead: 0, failed: 0 };
  while (Date.now() < stopAt) {
    if (!kept || kept.project !== account.project_id || kept.until < Date.now()) kept = { project: account.project_id, ...(await googlePass(account, http)) };
    const list = await store.claim(BATCH);
    if (!list.length) break;
    const good = new Set<string>(), again = new Set<string>(), dead = new Set<string>(), pass = kept.token;
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(LANES, list.length) }, async () => {
      for (let w = list[next++]; w; w = list[next++]) {
        const r = await ring(w, account.project_id, pass, http, api);
        if (r.outcome === 'sent') { good.add(w.notification_id); out.phones += 1; }
        else if (r.outcome === 'dead') dead.add(w.token);
        else { again.add(w.notification_id); out.failed += 1; out.why ??= r.why; }
      }
    }));
    // Done: it rang on at least one phone, or none of the person's phones exist any more.
    const done = [...new Set(list.map((w) => w.notification_id))].filter((id) => good.has(id) || !again.has(id));
    await store.done(done, [...dead]);
    out.alerts += good.size; out.dead += dead.size;
    if (out.failed) { if (/ 401 /.test(out.why ?? '')) kept = null; break; }   // Firebase is refusing: leave the rest for the next minute
  }
  return out;
}

/** Compares two keys without telling from the time it takes how much of them is the same. */
export function sameKey(a: string, b: string) {
  const x = textBytes(a), y = textBytes(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < x.length; i++) diff |= x[i]! ^ (y[i % (y.length || 1)] ?? 0);
  return diff === 0;
}
