// The small part of the Supabase web address (REST, login, files) that the website and both apps use, answered
// by the copy inside this page. Each request runs as the signed-in person, so the real access rules decide.
import type { PGlite, Transaction } from '@electric-sql/pglite';

export type Ask = { method: string; url: string; headers: Record<string, string>; body: string | null };
/** `changed`: something was saved, so the other two programs should look again. */
export type Answer = { status: number; headers: Record<string, string>; body: string; changed?: boolean };
type Tx = Transaction;
type Column = { name: string; type: string };
type Link = { name: string; from: string; column: string; to: string; toColumn: string };
type Fn = { args: { name: string; type: string }[]; set: boolean; row: boolean; void: boolean };

const id = (s: string) => '"' + s.replaceAll('"', '""') + '"';
const lit = (s: string) => "'" + s.replaceAll("'", "''") + "'";
const json = (status: number, body: unknown, headers: Record<string, string> = {}): Answer =>
  ({ status, headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

/* ---------- What tables, links and functions there are ---------- */

export class Schema {
  tables = new Map<string, Column[]>();
  links: Link[] = [];
  fns = new Map<string, Fn[]>();

  static async read(db: PGlite) {
    const s = new Schema();
    const cols = await db.query<{ t: string; name: string; type: string }>(`select c.relname t, a.attname name, format_type(a.atttypid, a.atttypmod) type
      from pg_attribute a join pg_class c on c.oid = a.attrelid where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v') and a.attnum > 0 and not a.attisdropped order by c.relname, a.attnum`);
    for (const c of cols.rows) s.tables.set(c.t, [...(s.tables.get(c.t) ?? []), { name: c.name, type: c.type }]);
    s.links = (await db.query<Link>(`select k.conname name, f.relname "from", fa.attname "column", t.relname "to", ta.attname "toColumn"
      from pg_constraint k join pg_class f on f.oid = k.conrelid join pg_class t on t.oid = k.confrelid
      join pg_attribute fa on fa.attrelid = k.conrelid and fa.attnum = k.conkey[1] join pg_attribute ta on ta.attrelid = k.confrelid and ta.attnum = k.confkey[1]
      where k.contype = 'f' and array_length(k.conkey, 1) = 1 and f.relnamespace = 'public'::regnamespace and t.relnamespace = 'public'::regnamespace`)).rows;
    const fns = await db.query<{ name: string; args: { name: string; type: string }[] | null; set: boolean; row: boolean; void: boolean }>(`select p.proname name, p.proretset "set",
        (t.typtype = 'c' or p.prorettype = 'record'::regtype) "row", p.prorettype = 'void'::regtype "void",
        (select json_agg(json_build_object('name', p.proargnames[i], 'type', format_type(a, null)) order by i) from unnest(p.proargtypes::oid[]) with ordinality u(a, i)) args
      from pg_proc p join pg_type t on t.oid = p.prorettype where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'`);
    for (const f of fns.rows) s.fns.set(f.name, [...(s.fns.get(f.name) ?? []), { args: f.args ?? [], set: f.set, row: f.row, void: f.void }]);
    return s;
  }
}

/* ---------- select=…, filters, order ---------- */

type Pick = { alias?: string; name: string; hint?: string; inner?: boolean; sub?: Pick[] };

/** Reads "*,job_roles(name),lines:invoice_lines(*)" into a tree. */
export function readSelect(text: string): Pick[] {
  let at = 0;
  const list = (): Pick[] => {
    const out: Pick[] = [];
    while (at < text.length && text[at] !== ')') {
      let word = '';
      while (at < text.length && !',()'.includes(text[at]!)) word += text[at++];
      const m = /^(?:([^:!]+):(?!:))?([^!]+)((?:![^!]+)*)$/.exec(word.trim());
      if (!m) throw fail(400, 'PGRST100', `Cannot read select=${text}`);
      const p: Pick = { alias: m[1], name: m[2]! };
      for (const h of (m[3] ?? '').split('!').filter(Boolean)) { if (h === 'inner') p.inner = true; else if (h !== 'left') p.hint = h; }
      if (text[at] === '(') { at++; p.sub = list(); at++; }
      out.push(p);
      if (text[at] === ',') at++;
    }
    return out;
  };
  return list();
}

type Problem = Error & { status: number; code: string; details?: string | null; hint?: string | null };
function fail(status: number, code: string, message: string, details: string | null = null): Problem {
  return Object.assign(new Error(message), { status, code, details, hint: null });
}

/** Splits "a,b,(c,d)" and quoted values at the top-level commas. */
function split(s: string): string[] {
  const out: string[] = [];
  let depth = 0, quoted = false, word = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) { if (c === '\\') { word += c + (s[++i] ?? ''); continue; } if (c === '"') quoted = false; word += c; continue; }
    if (c === '"') quoted = true;
    if (c === '(' || c === '{') depth++;
    if (c === ')' || c === '}') depth--;
    if (c === ',' && depth === 0) { out.push(word); word = ''; } else word += c;
  }
  if (word || out.length) out.push(word);
  return out;
}
const unquote = (s: string) => (s.length > 1 && s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1).replace(/\\(.)/g, '$1') : s);

const OPS: Record<string, string> = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'like', ilike: 'ilike', cs: '@>', cd: '<@', ov: '&&' };

/** One filter, such as status=eq.active or not.in.(a,b), as a condition on `col`. */
function condition(col: string, text: string): string {
  let rest = text, not = '';
  if (rest.startsWith('not.')) { not = 'not '; rest = rest.slice(4); }
  const dot = rest.indexOf('.');
  const op = rest.slice(0, dot), value = rest.slice(dot + 1);
  if (op === 'is') {
    if (!['null', 'true', 'false', 'unknown'].includes(value.toLowerCase())) throw fail(400, 'PGRST100', `Cannot read is.${value}`);
    return `${not}${col} is ${value}`;
  }
  if (op === 'in') {
    const list = split(value.replace(/^\(|\)$/g, '')).map((v) => lit(unquote(v)));
    return `${not}${list.length ? `${col} in (${list.join(',')})` : 'false'}`;
  }
  const sign = OPS[op];
  if (!sign) throw fail(400, 'PGRST100', `Unknown filter ${op}`);
  return `${not}${col} ${sign} ${lit(op.endsWith('like') ? value.replaceAll('*', '%') : value)}`;
}

/** or=(a.eq.1,and(b.is.null,c.gt.2)) */
function group(text: string, join: 'or' | 'and', table: string): string {
  const parts = split(text.replace(/^\(|\)$/g, '')).map((p) => {
    const nested = /^(not\.)?(or|and)(\(.*\))$/s.exec(p);
    if (nested) return `${nested[1] ? 'not ' : ''}${group(nested[3]!, nested[2] as 'or' | 'and', table)}`;
    const dot = p.indexOf('.');
    const rest = p.slice(dot + 1), m = /^((?:not\.)?\w+\.)(".*")$/s.exec(rest);
    return condition(`${table}.${id(p.slice(0, dot))}`, m ? m[1] + unquote(m[2]!) : rest);
  });
  return `(${parts.map((p) => `(${p})`).join(` ${join} `)})`;
}

const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']);
type Query = { where: Map<string, string[]>; order: Map<string, string>; limit: Map<string, number>; offset: number };

function readQuery(params: URLSearchParams, alias: (path: string) => string): Query {
  const q: Query = { where: new Map(), order: new Map(), limit: new Map(), offset: 0 };
  const add = (path: string, sql: string) => q.where.set(path, [...(q.where.get(path) ?? []), sql]);
  for (const [key, value] of params) {
    const dot = key.lastIndexOf('.');
    const path = dot < 0 ? '' : key.slice(0, dot), name = key.slice(dot + 1);
    if (name === 'order') {
      q.order.set(path, value.split(',').map((o) => {
        const [col, ...how] = o.split('.');
        return `${alias(path)}.${id(col!)}${how.includes('desc') ? ' desc' : ''}${how.includes('nullsfirst') ? ' nulls first' : how.includes('nullslast') ? ' nulls last' : ''}`;
      }).join(', '));
    } else if (name === 'limit') q.limit.set(path, Number(value));
    else if (name === 'offset') q.offset = Number(value);
    else if (name === 'or' || name === 'and') add(path, group(value, name, alias(path)));
    else if (!RESERVED.has(name)) add(path, condition(`${alias(path)}.${id(name)}`, value));
  }
  return q;
}

/** The columns and linked rows asked for, as a select list. */
function selectList(schema: Schema, table: string, picks: Pick[], me: string, path: string, q: Query, inner: string[]): string {
  return picks.map((p) => {
    if (!p.sub) {
      if (p.name === '*') return `${me}.*`;
      const [col, type] = p.name.split('::');
      return `${me}.${id(col!)}${type ? `::${type}` : ''}${p.alias ? ` as ${id(p.alias)}` : ''}`;
    }
    const as = p.alias ?? p.name, key = path ? `${path}.${as}` : as, sub = aliasOf(key);
    const fits = (l: Link) => !p.hint || l.name === p.hint || l.column === p.hint;
    const one = schema.links.filter((l) => l.from === table && l.to === p.name && fits(l));
    const many = one.length ? [] : schema.links.filter((l) => l.to === table && l.from === p.name && fits(l));
    const found = one[0] ?? many[0];
    if (!found) throw fail(400, 'PGRST200', `Could not find a relationship between '${table}' and '${p.name}'`);
    if (one.length + many.length > 1) throw fail(300, 'PGRST201', `Could not embed because more than one relationship was found for '${table}' and '${p.name}'`);
    const on = one.length ? `${sub}.${id(found.toColumn)} = ${me}.${id(found.column)}` : `${sub}.${id(found.column)} = ${me}.${id(found.toColumn)}`;
    const cond = [on, ...(q.where.get(key) ?? [])].join(' and ');
    const list = selectList(schema, p.name, p.sub, sub, key, q, inner);
    const body = `select ${list} from ${id(p.name)} ${sub} where ${cond}${q.order.has(key) ? ` order by ${q.order.get(key)}` : ''}${q.limit.has(key) ? ` limit ${q.limit.get(key)}` : ''}`;
    if (p.inner) inner.push(`exists (select 1 from ${id(p.name)} ${sub} where ${cond})`);
    return one.length ? `(select row_to_json(x) from (${body}) x) as ${id(as)}` : `coalesce((select json_agg(row_to_json(x)) from (${body}) x), '[]') as ${id(as)}`;
  }).join(', ');
}
const aliasOf = (path: string) => (path ? id('t_' + path) : id('t'));

/* ---------- One request ---------- */

const STATUS: Record<string, number> = { '42501': 403, '23505': 409, '23503': 409, '42P01': 404, '42883': 404, '57014': 500 };
const rowsOf = async (tx: Tx, sql: string, params: unknown[] = []) => (await tx.query<{ j: string }>(sql, params)).rows[0]?.j ?? '[]';

export async function rest(db: PGlite, schema: Schema, ask: Ask, claims: Record<string, unknown> | null): Promise<Answer> {
  try {
    return await db.transaction(async (tx) => {
      await tx.query("select set_config('request.jwt.claims', $1, true)", [claims ? JSON.stringify(claims) : '']);
      await tx.exec(`set local role ${claims ? 'authenticated' : 'anon'}`);
      const done = await answer(tx, schema, ask);
      if (ask.method !== 'GET' && ask.method !== 'HEAD') done.changed = (await tx.query<{ w: boolean }>('select pg_current_xact_id_if_assigned() is not null w')).rows[0]!.w;
      return done;
    });
  } catch (e) {
    const p = e as Partial<Problem> & { detail?: string };
    const code = p.code ?? 'XX000';
    const status = p.status ?? STATUS[code] ?? (code.startsWith('P0') || code.startsWith('2') || code.startsWith('4') ? 400 : 500);
    return json(status, { code, message: p.message ?? String(e), details: p.details ?? p.detail ?? null, hint: p.hint ?? null });
  }
}

async function answer(tx: Tx, schema: Schema, ask: Ask): Promise<Answer> {
  const url = new URL(ask.url);
  const path = decodeURIComponent(url.pathname.replace(/^.*\/rest\/v1\//, ''));
  const prefer = ask.headers.prefer ?? '';
  const single = (ask.headers.accept ?? '').includes('vnd.pgrst.object');
  const params = url.searchParams;
  const send = (rows: string, status = 200, headers = {}): Answer => {
    if (!single) return json(status, rows, headers);
    const list = JSON.parse(rows) as unknown[];
    if (list.length !== 1) throw fail(406, 'PGRST116', 'Cannot coerce the result to a single JSON object', `The result contains ${list.length} rows`);
    return json(status, list[0], headers);
  };

  if (path.startsWith('rpc/')) return callFunction(tx, schema, path.slice(4), ask, params, send);

  const table = path, columns = schema.tables.get(table);
  if (!columns) throw fail(404, 'PGRST205', `Could not find the table 'public.${table}'`);
  const t = aliasOf('');
  const q = readQuery(params, aliasOf);
  const inner: string[] = [];
  const list = selectList(schema, table, readSelect(params.get('select') ?? '*'), t, '', q, inner);
  const where = [...(q.where.get('') ?? []), ...inner];
  const whereSql = where.length ? ` where ${where.join(' and ')}` : '';
  const wants = prefer.includes('return=representation');
  /** Changed rows come back through the same select list, so linked names work there too. */
  const changed = async (sql: string, args: unknown[], status: number) => {
    if (!wants) { await tx.query(sql, args); return { status: status === 200 ? 204 : status, headers: {}, body: '' }; }
    return send(await rowsOf(tx, `with t as (${sql} returning ${id(table)}.*) select coalesce(json_agg(row_to_json(r)), '[]')::text j from (select ${list} from t) r`, args), status);
  };

  if (ask.method === 'GET' || ask.method === 'HEAD') {
    const body = `select ${list} from ${id(table)} ${t}${whereSql}`;
    const page = `${q.order.has('') ? ` order by ${q.order.get('')}` : ''}${q.limit.has('') ? ` limit ${q.limit.get('')}` : ''}${q.offset ? ` offset ${q.offset}` : ''}`;
    const headers: Record<string, string> = {};
    if (prefer.includes('count=')) headers['content-range'] = `*/${(await tx.query<{ n: number }>(`select count(*)::int n from ${id(table)} ${t}${whereSql}`)).rows[0]!.n}`;
    if (ask.method === 'HEAD') return { status: 200, headers, body: '' };
    return send(await rowsOf(tx, `select coalesce(json_agg(row_to_json(r)), '[]')::text j from (${body}${page}) r`), 200, headers);
  }

  if (ask.method === 'POST') {
    const data = JSON.parse(ask.body ?? '{}') as Record<string, unknown> | Record<string, unknown>[];
    const rows = Array.isArray(data) ? data : [data];
    if (!rows.length) return json(201, '[]');
    const cols = params.get('columns')?.split(',').map((c) => unquote(c)) ?? Object.keys(rows[0]!);
    const names = cols.map(id).join(', ');
    let sql = `insert into ${id(table)} (${names}) select ${names} from json_populate_recordset(null::${id(table)}, $1::json)`;
    if (prefer.includes('resolution=')) {
      const key = params.get('on_conflict')?.split(',') ?? await primaryKey(tx, table);
      const set = cols.filter((c) => !key.includes(c));
      sql += ` on conflict (${key.map(id).join(', ')}) do ${prefer.includes('merge') && set.length ? `update set ${set.map((c) => `${id(c)} = excluded.${id(c)}`).join(', ')}` : 'nothing'}`;
    }
    return changed(sql, [JSON.stringify(rows)], 201);
  }
  if (ask.method === 'PATCH') {
    const data = JSON.parse(ask.body ?? '{}') as Record<string, unknown>;
    const plain = readQuery(params, () => id(table)).where.get('') ?? [];
    return changed(`update ${id(table)} set ${Object.keys(data).map((c) => `${id(c)} = new_.${id(c)}`).join(', ')} from json_populate_record(null::${id(table)}, $1::json) new_${plain.length ? ` where ${plain.join(' and ')}` : ''}`, [JSON.stringify(data)], 200);
  }
  if (ask.method === 'DELETE') {
    const plain = readQuery(params, () => id(table)).where.get('') ?? [];
    return changed(`delete from ${id(table)}${plain.length ? ` where ${plain.join(' and ')}` : ''}`, [], 200);
  }
  throw fail(405, 'PGRST117', `Method ${ask.method} is not supported`);
}

async function primaryKey(tx: Tx, table: string): Promise<string[]> {
  return (await tx.query<{ n: string }>('select a.attname n from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) where i.indisprimary and i.indrelid = $1::regclass', [`public.${table}`])).rows.map((r) => r.n);
}

async function callFunction(tx: Tx, schema: Schema, name: string, ask: Ask, params: URLSearchParams, send: (rows: string) => Answer): Promise<Answer> {
  const given = (ask.method === 'GET' ? Object.fromEntries(params) : JSON.parse(ask.body || '{}')) as Record<string, unknown>;
  const keys = Object.keys(given);
  const fn = (schema.fns.get(name) ?? []).find((f) => keys.every((k) => f.args.some((a) => a.name === k)));
  if (!fn) throw fail(404, 'PGRST202', `Could not find the function public.${name}(${keys.join(', ')}) in the schema cache`);
  const used = fn.args.filter((a) => keys.includes(a.name));
  const args = used.map((a) => `${id(a.name)} => a_.${id(a.name)}`).join(', ');
  const from = used.length ? `json_to_record($1::json) as a_(${used.map((a) => `${id(a.name)} ${a.type}`).join(', ')})` : '';
  const body = [JSON.stringify(given)];
  if (!fn.set && !fn.row) {
    const row = (await tx.query<{ j: string | null }>(`select to_json(${id(name)}(${args}))::text j${from ? ` from ${from}` : ''}`, from ? body : [])).rows[0];
    return fn.void ? { status: 204, headers: {}, body: '' } : json(200, row?.j ?? 'null');
  }
  const q = readQuery(ask.method === 'GET' ? new URLSearchParams() : params, () => 'r');
  const where = q.where.get('') ?? [];
  const tail = `${where.length ? ` where ${where.join(' and ')}` : ''}${q.order.has('') ? ` order by ${q.order.get('')}` : ''}${q.limit.has('') ? ` limit ${q.limit.get('')}` : ''}${q.offset ? ` offset ${q.offset}` : ''}`;
  const call = `${from ? `${from}, lateral ` : ''}${id(name)}(${args}) r`;
  const rows = await rowsOf(tx, `select coalesce(json_agg(${fn.row ? 'row_to_json(x)' : 'x.r'}), '[]')::text j from (select r.* from ${call}${tail}) x`, from ? body : []);
  if (!fn.set) return json(200, JSON.stringify((JSON.parse(rows) as unknown[])[0] ?? null));
  return send(rows);
}
