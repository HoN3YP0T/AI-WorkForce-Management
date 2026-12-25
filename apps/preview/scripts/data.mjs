// Makes the start state of the preview: a fresh copy with all migrations, access rules and made-up staff,
// as it looks at one fixed moment. Output: dist/data/*.wasm (gzip files; the page host only serves known file types), read by src/worker.ts.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { START } from '../src/clock.mjs';

/** Leaves out the database's own log files except the current one: the others are finished or spare, and 5 times the size of the data. */
function dropOldLog(tar, current, end) {
  const parts = [];
  for (let at = 0; at + 512 <= tar.length;) {
    const head = tar.subarray(at, at + 512);
    const name = head.toString('latin1', 0, 100).replace(/\0.*$/s, '');
    if (!name) break;
    const size = parseInt(head.toString('latin1', 124, 136).replace(/\0.*$/s, '').trim() || '0', 8);
    const next = at + 512 + Math.ceil(size / 512) * 512;
    const log = /pg_wal\/([0-9A-F]{24})$/.exec(name);
    if (log?.[1] === current) tar.fill(0, at + 512 + Math.ceil(end / 8192) * 8192, at + 512 + size);   // old bytes after the last entry
    if (!log || log[1] === current) parts.push(tar.subarray(at, next));
    at = next;
  }
  return Buffer.concat([...parts, Buffer.alloc(1024)]);
}

const here = path.resolve(import.meta.dirname, '..');
const sql = path.resolve(here, '../../supabase');
const out = path.join(here, 'dist/data');
fs.mkdirSync(out, { recursive: true });

// The copy lives at the fixed moment, so the sample duties, late people and salaries always look the same.
const real = Date.now.bind(Date);
const began = real();
Date.now = () => START + (real() - began);
const lap = (name) => console.log(name.padEnd(46), ((real() - began) / 1000).toFixed(1) + 's');

const db = await PGlite.create({ extensions: { pgcrypto } });
const run = async (file) => {
  try { await db.exec(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error(`${path.basename(file)}: ${e.message}`); }
  lap(path.basename(file));
};
for (const q of ["alter system set wal_recycle = off", "alter system set min_wal_size = '32MB'", 'select pg_reload_conf()']) await db.exec(q);
await run(path.join(sql, 'tests/supabase-shim.sql'));
for (const f of fs.readdirSync(path.join(sql, 'migrations')).sort()) await run(path.join(sql, 'migrations', f));
for (const f of ['seed.sql', 'seed_phase2.sql', 'seed_phase3.sql', 'seed_phase4.sql', 'seed_demo.sql', 'seed_large.sql']) await run(path.join(sql, f));
await run(path.join(here, 'scripts/people.sql'));
await run(path.join(here, 'scripts/week.sql'));
await run(path.join(sql, 'seed_automatic.sql'));
await run(path.join(here, 'scripts/today.sql'));
await run(path.join(here, 'scripts/money.sql'));

// The change history of making 1,000 sample staff is 90 MB of nothing useful: keep the newest lines only.
await db.exec(`set session_replication_role = replica;
  create temp table keep as select * from audit_log order by id desc limit 400; truncate audit_log; insert into audit_log overriding system value select * from keep order by id; drop table keep;
  set session_replication_role = origin;`);
for (const q of ['vacuum full', 'analyze', 'checkpoint', 'select pg_switch_wal()', 'checkpoint']) await db.exec(q);
lap('tidy');
console.log((await db.query("select (select count(*) from employees where status='active') staff, (select count(*) from hotels) hotels, (select count(*) from duties) duties, pg_size_pretty(pg_database_size(current_database())) size, now()")).rows[0]);
const log = (await db.query('select f.file_name f, f.file_offset at from pg_walfile_name_offset(pg_current_wal_insert_lsn()) f')).rows[0];
const tar = dropOldLog(zlib.gunzipSync(Buffer.from(await (await db.dumpDataDir('gzip')).arrayBuffer())), log.f, log.at);
await db.close();

const put = (name, bytes) => { const z = zlib.gzipSync(bytes, { level: 9 }); fs.writeFileSync(path.join(out, name), z); console.log(name.padEnd(14), (bytes.length / 1e6).toFixed(1) + ' MB to', (z.length / 1e6).toFixed(1) + ' MB'); };
put('start.wasm', tar);
const lib = path.dirname(new URL(import.meta.resolve('@electric-sql/pglite')).pathname);
put('engine.wasm', fs.readFileSync(path.join(lib, 'pglite.wasm')));
put('files.wasm', fs.readFileSync(path.join(lib, 'pglite.data')));
fs.copyFileSync(path.join(lib, 'pgcrypto.tar.gz'), path.join(out, 'crypto.wasm'));
process.exit(0);
