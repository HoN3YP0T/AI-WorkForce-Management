// Photos and papers: new ones stay in this page, the made-up staff get drawn samples.
import type { PGlite } from '@electric-sql/pglite';
import type { Answer, Ask } from './rest';

const kept = new Map<string, string>();
const reply = (status: number, body: unknown): Answer => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const INK = ['#1746FF', '#0B6B42', '#7A4F00', '#5B2DB3', '#B5341A', '#0B5E78'];
const pickInk = (s: string) => INK[[...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % INK.length]!;
const svg = (s: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s)}`;

function sampleFace(key: string) {
  const c = pickInk(key);
  return svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 380"><rect width="300" height="380" fill="#DCE6FF"/><path d="M0 250h40v-90h50v60h36v-110h54v80h40v-50h44v110h36v130H0z" fill="#fff" opacity=".7"/><path d="M52 380c4-84 48-118 98-118s94 34 98 118z" fill="${c}"/><rect x="128" y="214" width="44" height="58" rx="20" fill="#B98562"/><ellipse cx="150" cy="168" rx="56" ry="68" fill="#C99674"/><path d="M92 160c-4-62 28-84 60-84 36 0 60 24 56 86-10-30-26-42-56-42-32 0-50 12-60 40z" fill="#2A1E1A"/><circle cx="130" cy="168" r="5" fill="#2A1E1A"/><circle cx="170" cy="168" r="5" fill="#2A1E1A"/><path d="M130 202q20 16 40 0" fill="none" stroke="#7A3F2A" stroke-width="5" stroke-linecap="round"/><text x="150" y="364" text-anchor="middle" font-family="sans-serif" font-size="17" font-weight="700" fill="#fff">SAMPLE PHOTO</text></svg>`);
}
function sampleCard(key: string) {
  const c = pickInk(key);
  return svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 280"><rect width="260" height="280" fill="#8A7B66"/><g transform="rotate(-3 130 140)"><rect x="18" y="56" width="224" height="160" rx="12" fill="#F6F3EA"/><path d="M18 88V68a12 12 0 0 1 12-12h200a12 12 0 0 1 12 12v20z" fill="${c}"/><text x="32" y="78" font-family="sans-serif" font-size="14" font-weight="700" fill="#fff">SAMPLE CARD</text><rect x="32" y="102" width="62" height="76" rx="6" fill="${c}" opacity=".2"/><circle cx="63" cy="130" r="14" fill="${c}"/><path d="M39 178c3-30 45-30 48 0z" fill="${c}"/><g fill="#5A6078"><rect x="108" y="104" width="116" height="9" rx="4"/><rect x="108" y="124" width="84" height="9" rx="4"/><rect x="108" y="144" width="102" height="9" rx="4"/></g><rect x="108" y="164" width="96" height="15" rx="4" fill="${c}"/><text x="32" y="203" font-family="sans-serif" font-size="11" fill="#5A6078">Made up, not a real person</text></g></svg>`);
}

export async function files(db: PGlite, ask: Ask, path: string, claims: Record<string, unknown> | null): Promise<Answer> {
  const m = /\/storage\/v1\/object\/(sign\/)?([^/]+)\/(.+)$/.exec(path);
  if (!m || !claims) return reply(400, { message: 'Not found' });
  const bucket = m[2]!, name = decodeURIComponent(m[3]!), key = `${bucket}/${name}`;
  const as = <T>(sql: string) => db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    await tx.exec('set local role authenticated');
    return (await tx.query<T>(sql, [bucket, name])).rows;
  });
  try {
    if (m[1]) {   // open a file: the same access rule as the real one for files sent in this visit
      if (kept.has(key) && !(await as('select 1 from storage.objects where bucket_id = $1 and name = $2')).length) return reply(400, { message: 'Object not found' });
      return reply(200, { signedURL: kept.get(key) ?? (bucket === 'attendance-selfies' || /photo|face/i.test(name) ? sampleFace(key) : sampleCard(key)) });
    }
    if (ask.method === 'POST' || ask.method === 'PUT') {
      await as('insert into storage.objects (bucket_id, name, owner) values ($1, $2, auth.uid())');
      const body = ask.body ?? '';
      kept.set(key, body.startsWith('data:') ? body : `data:${ask.headers['content-type'] ?? 'text/plain'};charset=utf-8,${encodeURIComponent(body)}`);
      return reply(200, { Key: key, path: name, Id: key });
    }
    return reply(200, {});
  } catch (e) { return reply(403, { statusCode: '403', error: 'Unauthorized', message: e instanceof Error ? e.message : String(e) }); }
}
