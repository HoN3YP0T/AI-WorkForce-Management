import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

/** Local PostgreSQL used for tests. Override with PGHOST / PGPORT / PGUSER. */
const base = {
  host: process.env.PGHOST ?? '/tmp',
  port: Number(process.env.PGPORT ?? 54329),
  user: process.env.PGUSER ?? 'postgres',
};

const root = join(__dirname, '..');

export type Who = { uid: string | null; aal?: 'aal1' | 'aal2' } | 'service';

export class TestDb {
  constructor(public client: pg.Client) {}

  /** Run SQL as the database owner (like a migration). */
  admin(sql: string, params: unknown[] = []) {
    return this.client.query(sql, params);
  }

  /** Run one statement as a signed-in user (or anon), the way the Supabase API does. */
  async as<T extends pg.QueryResultRow = any>(who: Who, sql: string, params: unknown[] = []) {
    await this.client.query('begin');
    try {
      if (who === 'service') {
        await this.client.query('set local role service_role');
      } else {
        await this.client.query(`set local role ${who.uid ? 'authenticated' : 'anon'}`);
        const claims = who.uid ? { sub: who.uid, role: 'authenticated', aal: who.aal ?? 'aal1' } : { role: 'anon' };
        await this.client.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
      }
      const res = await this.client.query<T>(sql, params);
      await this.client.query('commit');
      return res;
    } catch (e) {
      await this.client.query('rollback');
      throw e;
    }
  }

  /** Create a login the way Supabase sign-up does. Returns the user id. */
  async signUp(email: string): Promise<string> {
    const res = await this.client.query<{ id: string }>('insert into auth.users (email) values ($1) returning id', [email]);
    return res.rows[0]!.id;
  }

  close() {
    return this.client.end();
  }
}

/** Fresh database with the Supabase shim and every migration applied. */
export async function freshDb(name = 'workforce_test'): Promise<TestDb> {
  const adminClient = new pg.Client({ ...base, database: 'postgres' });
  await adminClient.connect();
  await adminClient.query(`drop database if exists ${name} with (force)`);
  await adminClient.query(`create database ${name}`);
  await adminClient.end();

  const client = new pg.Client({ ...base, database: name });
  await client.connect();
  await client.query(readFileSync(join(root, 'tests', 'supabase-shim.sql'), 'utf8'));
  for (const f of readdirSync(join(root, 'migrations')).filter((f) => f.endsWith('.sql')).sort()) {
    await client.query(readFileSync(join(root, 'migrations', f), 'utf8'));
  }
  return new TestDb(client);
}

export function loadSeed(db: TestDb) {
  return db.admin(readFileSync(join(root, 'seed.sql'), 'utf8'));
}
