import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { Finding } from '../../lib/shared/types.js';
import { tempDirectory } from '../shared/temp-project.js';
import { lint } from './helpers.js';

const bin = path.resolve(import.meta.dirname, '../../bin/loadwise.js');

// No fixture declares these packages, so every driver import is unresolved, as in a fresh clone.
function loopRules(source: string, files = {}): string[] {
  return lint(source, files)
    .filter((finding) => finding.ruleId.endsWith('-in-loop'))
    .map((finding) => `${finding.ruleId}:${finding.line}`);
}

test('uninstalled pg: a Pool or Client built from the import runs its query once per item', () => {
  assert.deepEqual(
    loopRules(`import { Pool } from 'pg';
      import pg from 'pg';
      const pool = new Pool();
      const client = new pg.Client();
      export async function load(ids: string[]) {
        for (const id of ids) {
          await pool.query('SELECT id FROM users WHERE id = $1', [id]);
          await client.query('SELECT id FROM teams WHERE id = $1', [id]);
        }
      }`),
    ['pg-query-in-loop:7', 'pg-query-in-loop:8'],
  );
});

test('uninstalled pg: a client exported by a project module and a typed parameter are recognised', () => {
  assert.deepEqual(
    loopRules(
      `import { pool } from './db.js';
      import type { PoolClient } from 'pg';
      export async function load(ids: string[], tx: PoolClient) {
        for (const id of ids) {
          await pool.query('SELECT id FROM users WHERE id = $1', [id]);
          await tx.query('SELECT id FROM teams WHERE id = $1', [id]);
        }
      }`,
      { 'db.ts': "import { Pool } from 'pg';\nexport const pool = new Pool();\n" },
    ),
    ['pg-query-in-loop:5', 'pg-query-in-loop:6'],
  );
});

test('uninstalled ioredis and redis: commands of a constructed client run once per item', () => {
  assert.deepEqual(
    loopRules(`import Redis from 'ioredis';
      import { createClient } from 'redis';
      class Cache {
        private readonly redis = new Redis();
        private readonly client = createClient();
        async load(keys: string[]) {
          for (const key of keys) {
            await this.redis.get(key);
            await this.client.hGetAll(key);
          }
        }
      }
      export { Cache };`),
    ['redis-command-in-loop:8', 'redis-command-in-loop:9'],
  );
});

test('uninstalled knex and kysely: reads started from the client run once per item', () => {
  assert.deepEqual(
    loopRules(`import knex from 'knex';
      import { Kysely } from 'kysely';
      const db = knex({ client: 'pg' });
      const kysely = new Kysely<any>({} as any);
      export async function load(ids: number[]) {
        for (const id of ids) {
          await db('orders').where({ id }).first();
          await kysely.selectFrom('invoices').selectAll().where('id', '=', id).executeTakeFirst();
        }
      }`),
    ['orm-query-in-loop:7', 'orm-query-in-loop:8'],
  );
});

test('uninstalled kysely: only select chains count, as with its types', () => {
  assert.deepEqual(
    loopRules(`import { Kysely } from 'kysely';
      const db = new Kysely<any>({} as any);
      export async function save(ids: number[]) {
        for (const id of ids) {
          await db.insertInto('audit').values({ id }).execute();
        }
      }`),
    [],
  );
});

test('look-alike pool, client and db objects that no driver import builds are not clients', () => {
  assert.deepEqual(
    loopRules(
      `import { Pool } from './local-pool.js';
      import { createClient } from './local-redis.js';
      const pool = new Pool();
      const client = createClient();
      const redis = { get: async (key: string) => key };
      const db = (table: string) => ({ where: (filter: object) => ({ first: async () => ({ table, filter }) }) });
      export async function load(ids: string[]) {
        for (const id of ids) {
          await pool.query('SELECT id FROM users WHERE id = $1', [id]);
          await client.get(id);
          await redis.get(id);
          await db('orders').where({ id }).first();
        }
      }`,
      {
        'local-pool.ts':
          'export class Pool { async query(text: string, values: unknown[]) { return { text, values }; } }',
        'local-redis.ts': 'export function createClient(): any { return {}; }',
      },
    ),
    [],
  );
});

test('a variable or property reassigned after its driver initializer is not a client', () => {
  assert.deepEqual(
    loopRules(`import { Pool } from 'pg';
      import Redis from 'ioredis';
      let pool = new Pool();
      pool = { query: async (text: string) => [text] };
      class Cache {
        private redis = new Redis();
        reset() { this.redis = { get: async (key: string) => key }; }
        async load(ids: string[]) {
          for (const id of ids) {
            await pool.query(id);
            await this.redis.get(id);
          }
        }
      }
      export { Cache };`),
    [],
  );
});

test('an annotated variable or property reassigned to a non-driver value is not a client', () => {
  assert.deepEqual(
    loopRules(`import { Pool } from 'pg';
      import Redis from 'ioredis';
      let pool: Pool;
      pool = { query: async (text: string) => [text] };
      class Cache {
        private redis: Redis = new Redis();
        reset() { this.redis = { get: async (key: string) => key }; }
        async load(ids: string[]) {
          for (const id of ids) {
            await pool.query(id);
            await this.redis.get(id);
          }
        }
      }
      export { Cache };`),
    [],
  );
});

test('an annotated property assigned a driver client in its constructor is a client', () => {
  assert.deepEqual(
    loopRules(`import { Pool } from 'pg';
      class Repository {
        private readonly pool: Pool;
        constructor() { this.pool = new Pool(); }
        async load(ids: string[]) {
          for (const id of ids) {
            await this.pool.query('SELECT id FROM users WHERE id = $1', [id]);
          }
        }
      }
      export { Repository };`),
    ['pg-query-in-loop:7'],
  );
});

test('an untyped value from an unrelated package with a driver-like name is not a client', () => {
  assert.deepEqual(
    loopRules(`import { Pool } from 'generic-pool';
      import { createClient } from '@supabase/supabase-js';
      const pool = new Pool();
      const client = createClient();
      export async function load(ids: string[]) {
        for (const id of ids) {
          await pool.query('SELECT 1', [id]);
          await client.get(id);
        }
      }`),
    [],
  );
});

// An installed package keeps today's type-based result even when its types do not resolve (pg
// without @types/pg), so installed projects report exactly what they did before the fallback.
test('the fallback stays off once the driver package is installed', (context) => {
  const directory = tempDirectory(context, 'loadwise-untyped-clients-');
  fs.writeFileSync(path.join(directory, 'tsconfig.json'), JSON.stringify({ include: ['index.ts'] }));
  fs.writeFileSync(
    path.join(directory, 'index.ts'),
    `import { Pool } from 'pg';
const pool = new Pool();
export async function load(ids: string[]) {
  for (const id of ids) await pool.query('SELECT id FROM users WHERE id = $1', [id]);
}
`,
  );
  const scan = () => {
    const result = spawnSync(process.execPath, [bin, 'perf', '--engine', 'js', '--json', '--include-contextual'], {
      cwd: directory,
      encoding: 'utf8',
      env: { ...process.env, LOADWISE_NO_CACHE: '1' },
    });
    // Exit code 1 means findings were reported.
    assert.ok(result.status === 0 || result.status === 1, result.stderr);
    return JSON.parse(result.stdout).findings.map((finding: Finding) => finding.ruleId);
  };
  assert.deepEqual(scan(), ['pg-query-in-loop']);
  fs.mkdirSync(path.join(directory, 'node_modules', 'pg'), { recursive: true });
  fs.writeFileSync(path.join(directory, 'node_modules', 'pg', 'package.json'), '{"name":"pg","main":"index.js"}');
  fs.writeFileSync(path.join(directory, 'node_modules', 'pg', 'index.js'), 'exports.Pool = class Pool {};\n');
  assert.deepEqual(scan(), []);
});
