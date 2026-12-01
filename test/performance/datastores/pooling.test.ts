import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { lint, withProgram } from '../helpers.js';
import { analyzeFile } from '../../../lib/performance/analyze.js';
import { packagePath } from '../../../lib/shared/package-root.js';
import { findSourceFile } from '../../types/source-files.js';

const poolTypes = `
  export interface PoolClient { query(sql: string): Promise<{}>; release(): void }
  export class Pool { connect(): Promise<PoolClient>; query(sql: string): Promise<{}> }
`;
const files = {
  'node_modules/@types/pg/index.d.ts': poolTypes,
  'node_modules/mongodb/index.d.ts': 'export class MongoClient { constructor(uri: string) }',
  'node_modules/redis/index.d.ts': 'export function createClient(): {connect(): Promise<void>}',
  'node_modules/@prisma/client/index.d.ts': 'export class PrismaClient {}',
  'node_modules/@aws-sdk/client-s3/index.d.ts': 'export class S3Client { constructor(config: {}) }',
  'node_modules/openai/index.d.ts': 'export default class OpenAI { constructor(options?: {}) }',
  'node_modules/@anthropic-ai/sdk/index.d.ts': 'export class Anthropic { constructor(options?: {}) }',
  'node_modules/stripe/index.d.ts': 'export default class Stripe { constructor(key: string) }',
  'node_modules/@types/express/index.d.ts': 'export interface Router { get(path: string, handle: () => void): void }',
  'node_modules/fastify/index.d.ts':
    'export interface FastifyInstance { post(path: string, options: {}, handle: () => void): void }',
};

test('detects package-verified pools and clients in a loop or an inline HTTP handler', () => {
  const findings = lint(
    [
      "import { Pool as DatabasePool } from 'pg';",
      "import * as mongo from 'mongodb';",
      "import { createClient as openRedis } from 'redis';",
      "import { PrismaClient } from '@prisma/client';",
      "import { createServer as serve } from 'node:http';",
      "import * as https from 'node:https';",
      "import type { Router } from 'express';",
      "import type { FastifyInstance } from 'fastify';",
      'declare const router: Router, fastify: FastifyInstance;',
      'for (const id of [1,2]) { new DatabasePool(); }',
      "[1,2].map(id => new mongo.MongoClient('mongodb://localhost'));",
      'serve(() => { openRedis(); });',
      'https.createServer({}, () => new PrismaClient());',
      "router.get('/users', () => new DatabasePool());",
      "fastify.post('/users', {}, () => openRedis());",
    ].join('\n'),
    files,
  );
  assert.deepEqual(
    findings.map(({ ruleId, line }) => [ruleId, line]),
    [10, 11, 12, 13, 14, 15].map((line) => ['pool-created-per-request-or-item', line]),
  );
});

test('persistent pools, lazy singletons, deferred functions and lookalikes stay quiet', () => {
  assert.deepEqual(
    lint(
      `
    import { Pool } from 'pg';
    import { createServer } from 'node:http';
    import { createClient } from 'redis';
    const pool = new Pool();
    function factory() { return new Pool(); }
    let shared: Pool | undefined;
    createServer(() => {
      shared ??= new Pool();
      if (!shared) shared = new Pool();
      const later = () => new Pool();
      pool.query('SELECT 1');
      function run(createClient: () => unknown) { [1,2].map(() => createClient()); }
    });
    function register(createServer: (callback: () => unknown) => void) {
      createServer(() => new Pool());
    }
    const custom = { get(path: string, callback: () => unknown) { return callback(); } };
    custom.get('/users', () => new Pool());
    function seed(Pool: new () => {}) { for (const id of [1,2]) new Pool(); }
  `,
      files,
    ),
    [],
  );
});

test('detects lost direct pg checkouts and accepts released or independently managed clients', () => {
  const findings = lint(
    [
      "import { Pool, type PoolClient } from 'pg';",
      'declare const pool: Pool, fake: {connect(): Promise<PoolClient>};',
      'async function run() {',
      "  await (await pool.connect()).query('SELECT 1');",
      "  (await (pool.connect()))!.query('BEGIN');",
      '  const client = await pool.connect();',
      "  try { await client.query('BEGIN'); await client.query('COMMIT'); } finally { client.release(); }",
      "  await pool.query('SELECT 1');",
      "  await (await fake.connect()).query('SELECT 1');",
      '}',
    ].join('\n'),
    files,
  );
  assert.deepEqual(
    findings.filter(({ ruleId }) => ruleId !== 'floating-promise').map(({ ruleId, line }) => [ruleId, line]),
    [
      ['pg-unreleased-checkout', 4],
      ['pg-unreleased-checkout', 5],
    ],
  );
});

test('nullish guards around the shared pool assignment allocate once', () => {
  const findings = lint(
    [
      "import { Pool } from 'pg';",
      "import { createServer } from 'node:http';",
      'let shared: Pool | null | undefined, other: Pool | undefined;',
      'createServer(() => {',
      '  if (shared == null) shared = new Pool();',
      '  if (null === shared) shared = new Pool();',
      '  if (shared === undefined) shared = new Pool();',
      '  if (shared !== null) shared = new Pool();',
      '  if (other == null) shared = new Pool();',
      '  let local: Pool | null = null; if (local === null) local = new Pool();',
      '  if (shared == null) { let shared: Pool; shared = new Pool(); }',
      '});',
    ].join('\n'),
    files,
  );
  assert.deepEqual(
    findings.map(({ ruleId, line }) => [ruleId, line]),
    [8, 9, 10, 11].map((line) => ['pool-created-per-request-or-item', line]),
  );
});

test('detects S3, OpenAI, Anthropic and Stripe clients created per loop item', () => {
  const findings = lint(
    [
      "import { S3Client } from '@aws-sdk/client-s3';",
      "import OpenAI from 'openai';",
      "import { Anthropic } from '@anthropic-ai/sdk';",
      "import Stripe from 'stripe';",
      'for (const id of [1,2]) {',
      '  new S3Client({ requestHandler: {} });',
      '  new OpenAI();',
      '  new Anthropic();',
      "  new Stripe('key');",
      '}',
    ].join('\n'),
    files,
  );
  assert.deepEqual(
    findings.map(({ ruleId, line }) => [ruleId, line]),
    [6, 7, 8, 9].map((line) => ['pool-created-per-request-or-item', line]),
  );
});

test('module-scope S3, OpenAI and Stripe clients stay quiet', () => {
  assert.deepEqual(
    lint(
      [
        "import { S3Client } from '@aws-sdk/client-s3';",
        "import Stripe from 'stripe';",
        'const s3 = new S3Client({ requestHandler: {} });',
        "const stripe = new Stripe('key');",
        'for (const id of [1,2]) { s3.constructor; stripe.constructor; }',
      ].join('\n'),
      files,
    ),
    [],
  );
});

test('a named default import of a client class is recognized, a namespace import is not', () => {
  const findings = lint(
    [
      "import { default as OpenAI } from 'openai';",
      "import * as Stripe from 'stripe';",
      'for (const id of [1,2]) {',
      '  new OpenAI();',
      "  new Stripe('key');",
      '}',
    ].join('\n'),
    files,
  );
  assert.deepEqual(
    findings.map(({ ruleId, line }) => [ruleId, line]),
    [['pool-created-per-request-or-item', 4]],
  );
});

test('detects drivers through parentheses, bracket members, const aliases and import-equals bindings', () => {
  const findings = lint(
    [
      "import { Pool as PgPool } from 'pg';",
      "import * as pgModule from 'pg';",
      "import pgRequired = require('pg');",
      "import pgDefault from 'pg';",
      "import type { Router } from 'express';",
      'declare const router: Router;',
      'const AliasedPool = PgPool;',
      'const { Pool: DestructuredPool } = pgModule;',
      'for (const id of [1,2]) {',
      '  new (PgPool)();',
      "  new pgModule['Pool']();",
      '  new AliasedPool();',
      '  new DestructuredPool();',
      '  new pgRequired.Pool();',
      '  new pgDefault.Pool();',
      '}',
      "router['get']('/users', () => new PgPool());",
    ].join('\n'),
    files,
  );
  assert.deepEqual(
    findings.map(({ ruleId, line }) => [ruleId, line]),
    [10, 11, 12, 13, 14, 15, 17].map((line) => ['pool-created-per-request-or-item', line]),
  );
});

test('detects a driver imported with an escaped module name', () => {
  const findings = lint(
    [String.raw`import { Pool } from 'p\u0067';`, 'for (const id of [1, 2]) new Pool();'].join('\n'),
    files,
  );
  assert.deepEqual(
    findings.map(({ ruleId, line }) => [ruleId, line]),
    [['pool-created-per-request-or-item', 2]],
  );
});

test('detects immutable aliases of Pool from the pg default import', () => {
  const findings = lint(
    [
      "import pg from 'pg';",
      'const { Pool } = pg;',
      'const AliasedPool = pg.Pool;',
      'const pgAlias = pg;',
      "const BracketPool = pgAlias['Pool'];",
      'class LocalPool {}',
      'const { Pool: OtherPool } = { Pool: LocalPool };',
      'let ReassignedPool = pg.Pool;',
      'ReassignedPool = LocalPool as typeof Pool;',
      'for (const id of [1, 2]) {',
      '  new Pool();',
      '  new AliasedPool();',
      '  new BracketPool();',
      '  new OtherPool();',
      '  new ReassignedPool();',
      '}',
    ].join('\n'),
    files,
  );
  assert.deepEqual(
    findings.map(({ ruleId, line }) => [ruleId, line]),
    [11, 12, 13].map((line) => ['pool-created-per-request-or-item', line]),
  );
});

test('a Stripe namespace alias is not a driver constructor but its default export is', () => {
  const findings = lint(
    [
      "import * as stripe from 'stripe';",
      'const StripeModule = stripe;',
      'const Stripe = StripeModule.default;',
      "for (const id of [1, 2]) new StripeModule('key');",
      "for (const id of [1, 2]) new Stripe('key');",
    ].join('\n'),
    files,
  );
  assert.deepEqual(
    findings.map(({ ruleId, line }) => [ruleId, line]),
    [['pool-created-per-request-or-item', 5]],
  );
});

test('reassignable aliases, dynamic members and bracket calls on other objects stay quiet', () => {
  assert.deepEqual(
    lint(
      [
        "import { Pool } from 'pg';",
        "import * as pgModule from 'pg';",
        'declare const key: string;',
        'let Reassigned = Pool;',
        'Reassigned = Pool;',
        'const custom = { get(path: string, callback: () => unknown) { return callback(); } };',
        'for (const id of [1,2]) {',
        '  new Reassigned();',
        '  new (pgModule as Record<string, typeof Pool>)[key]();',
        '}',
        "custom['get']('/users', () => new Pool());",
      ].join('\n'),
      files,
    ),
    [],
  );
});

// The fixture's main file is TypeScript, where require() is untyped; a CommonJS script is where
// the checker types a required driver.
function lintCommonJs(source: string) {
  const script = path.join(packagePath('test/performance/virtual-project'), 'app.cjs');
  return withProgram('export {};', { ...files, 'app.cjs': source }, (program) =>
    analyzeFile(
      program,
      findSourceFile(program, ({ fileName }) => path.resolve(fileName) === script),
    ),
  );
}

test('detects drivers bound by CommonJS require in a script', () => {
  const findings = lintCommonJs(
    [
      "const { Pool } = require('pg');",
      "const pg = require('pg');",
      "const Stripe = require('stripe');",
      'for (const id of [1, 2]) {',
      '  new Pool();',
      '  new pg.Pool();',
      "  new Stripe('key');",
      '}',
    ].join('\n'),
  );
  assert.deepEqual(
    findings.map(({ ruleId, line }) => [ruleId, line]),
    [5, 6, 7].map((line) => ['pool-created-per-request-or-item', line]),
  );
});

test('a required module that is not a default-exporting client stays quiet when called bare', () => {
  assert.deepEqual(
    lintCommonJs(
      [
        "const pg = require('pg');",
        "const local = require('./local.cjs');",
        'for (const id of [1, 2]) {',
        '  new pg();',
        '  new local.Pool();',
        '}',
      ].join('\n'),
    ),
    [],
  );
});

test('requires persistent storage before treating pool initialization as cached', () => {
  const repeated = lintCommonJs(
    [
      "const { Pool } = require('pg');",
      'for (const opts of [{}, {}]) {',
      '  const a = opts.pool ?? new Pool();',
      '  let local; local ??= new Pool();',
      '  let guard; if (!guard) guard = new Pool();',
      '  void [a, local, guard];',
      '}',
    ].join('\n'),
  );
  assert.deepEqual(
    repeated.map(({ ruleId, line }) => [ruleId, line]),
    [3, 4, 5].map((line) => ['pool-created-per-request-or-item', line]),
  );

  const persistent = lintCommonJs(
    [
      "const { Pool } = require('pg');",
      'let modulePool;',
      'for (const req of [1, 2]) {',
      '  modulePool ??= new Pool();',
      '  void [req, modulePool];',
      '}',
    ].join('\n'),
  );
  assert.deepEqual(persistent, []);
});

test('treats an imported shared cache object as persistent storage', () => {
  assert.deepEqual(
    lint(
      [
        "import { Pool } from 'pg';",
        "import { shared } from './cache.js';",
        'for (const req of [1, 2]) {',
        '  shared.pool ??= new Pool();',
        '  void req;',
        '}',
      ].join('\n'),
      { ...files, 'cache.ts': 'export const shared: { pool?: object } = {};' },
    ),
    [],
  );
});

test('resolves the real this receiver and shared aliases for property pool caches', () => {
  const persistent = lintCommonJs(
    [
      "const { Pool } = require('pg');",
      'const shared = {};',
      'class Service {',
      '  run() {',
      '    for (const req of [1, 2]) {',
      '      const result = { pool: (this.pool ??= new Pool()) };',
      '      const cache = shared;',
      '      cache.pool ??= new Pool();',
      '      void [req, result];',
      '    }',
      '  }',
      '}',
      'void Service;',
    ].join('\n'),
  );
  assert.deepEqual(persistent, []);

  const local = lintCommonJs(
    [
      "const { Pool } = require('pg');",
      'for (const req of [1, 2]) {',
      '  const cache = {};',
      '  cache.pool ??= new Pool();',
      '  void [req, cache];',
      '}',
    ].join('\n'),
  );
  assert.deepEqual(
    local.map(({ ruleId, line }) => [ruleId, line]),
    [['pool-created-per-request-or-item', 4]],
  );
});
