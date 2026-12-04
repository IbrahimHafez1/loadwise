import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import type { Finding } from '../../../lib/shared/types.js';
import { tempProject } from '../../shared/temp-project.js';
import { lint } from '../helpers.js';

const bin = path.resolve(import.meta.dirname, '../../../bin/loadwise.js');

// No fixture declares @prisma/client, so the client is unresolved, as in a clone before `prisma generate`.
function ruleLines(source: string, files = {}): string[] {
  return lint(source, files).map((finding) => `${finding.ruleId}:${finding.line}`);
}

const clientImport = "import { PrismaClient } from '@prisma/client';\nconst prisma = new PrismaClient();\n";
const lookalikeClient = 'const prisma = { user: { findUnique: async (args: unknown) => args } };\n';

test('ungenerated Prisma client: a delegate call in a loop runs once per item', () => {
  assert.deepEqual(
    ruleLines(`${clientImport}export async function load(ids: string[]) {
      for (const id of ids) {
        await prisma.user.findUnique({ where: { id } });
      }
    }`),
    ['prisma-query-in-loop:5'],
  );
});

test('ungenerated Prisma client: count compared with zero is an existence check', () => {
  assert.deepEqual(
    ruleLines(`${clientImport}export async function exists(email: string) {
      return (await prisma.user.count({ where: { email } })) > 0;
    }`),
    ['prisma-count-for-existence:4'],
  );
});

test('ungenerated Prisma client: a client re-exported by a project module is recognised', () => {
  assert.deepEqual(
    ruleLines(
      `import { db } from './db.js';
      export async function load(ids: string[]) {
        for (const id of ids) {
          await db.order.findFirst({ where: { id } });
        }
      }`,
      { 'db.ts': `${clientImport}export const db = prisma;\n` },
    ),
    ['prisma-query-in-loop:4'],
  );
});

test('ungenerated Prisma client: a client annotated from the package import is recognised', () => {
  assert.deepEqual(
    ruleLines(`import type { PrismaClient } from '@prisma/client';
      export async function load(client: PrismaClient, ids: string[]) {
        for (const id of ids) {
          await client.invoice.findUnique({ where: { id } });
        }
      }`),
    ['prisma-query-in-loop:4'],
  );
});

test('ungenerated Prisma client: schema.prisma confirms model names when it exists', (context) => {
  const directory = tempProject(context, {
    'tsconfig.json': JSON.stringify({ include: ['index.ts'] }),
    'prisma/schema.prisma': 'model User {\n  id String @id\n}\n',
    'index.ts': `${clientImport}export async function load(ids: string[]) {
  for (const id of ids) {
    await prisma.user.findUnique({ where: { id } });
    await prisma.ghost.findUnique({ where: { id } });
  }
}
`,
  });
  const result = spawnSync(process.execPath, [bin, 'perf', '--engine', 'js', '--json', '--include-contextual'], {
    cwd: directory,
    encoding: 'utf8',
    env: { ...process.env, LOADWISE_NO_CACHE: '1' },
  });
  // Exit code 1 means findings were reported.
  assert.ok(result.status === 0 || result.status === 1, result.stderr);
  const lines = JSON.parse(result.stdout)
    .findings.filter((finding: Finding) => finding.ruleId === 'prisma-query-in-loop')
    .map((finding: Finding) => finding.line);
  assert.deepEqual(lines, [5]);
});

test('a lookalike prisma object or class that is not a PrismaClient is not reported', () => {
  assert.deepEqual(
    ruleLines(`import { PrismaClient } from './fake-client.js';
      const prisma = new PrismaClient();
      export async function load(ids: string[]) {
        for (const id of ids) {
          await prisma.user.findUnique({ where: { id } });
        }
      }`),
    [],
  );
  assert.deepEqual(
    ruleLines(`${lookalikeClient}export async function load(ids: string[]) {
      for (const id of ids) {
        await prisma.user.findUnique({ where: { id } });
      }
    }`),
    [],
  );
});

test('a client of unknown origin is not reported', () => {
  assert.deepEqual(
    ruleLines(`export async function load(prisma: any, ids: string[]) {
      for (const id of ids) {
        await prisma.user.findUnique({ where: { id } });
      }
    }`),
    [],
  );
});

test('a client reassigned to a non-Prisma value is not reported', () => {
  assert.deepEqual(
    ruleLines(`import { PrismaClient } from '@prisma/client';
      let prisma = new PrismaClient();
      prisma = { user: { findUnique: async (args: unknown) => args } } as any;
      export async function load(ids: string[]) {
        for (const id of ids) {
          await prisma.user.findUnique({ where: { id } });
        }
      }`),
    [],
  );
});

const storeLoop = (assignment: string) => `import { Store } from './db.js';
      const store = new Store();
      ${assignment}
      export async function load(ids: string[]) {
        for (const id of ids) {
          await store.client.user.findUnique({ where: { id } });
        }
      }`;
const storeFile = (modifier: string) => ({
  'db.ts': `import { PrismaClient } from '@prisma/client';
export class Store { ${modifier}client = new PrismaClient(); }
`,
});

test('a public property reassigned in the consuming file is not reported', () => {
  assert.deepEqual(
    ruleLines(
      storeLoop('store.client = { user: { findUnique: async (args: unknown) => args } } as any;'),
      storeFile(''),
    ),
    [],
  );
});

// A third file could replace a public mutable property, so only readonly, private or annotated ones count.
test('an unannotated public mutable property is not recognised', () => {
  assert.deepEqual(ruleLines(storeLoop(''), storeFile('')), []);
});

test('a public property annotated as PrismaClient is recognised', () => {
  const annotated = {
    'db.ts': `import { PrismaClient } from '@prisma/client';
export class Store { client: PrismaClient = new PrismaClient(); }
`,
  };
  assert.deepEqual(ruleLines(storeLoop(''), annotated), ['prisma-query-in-loop:6']);
});

test('a private property is recognised', () => {
  assert.deepEqual(
    ruleLines(
      `import { PrismaClient } from '@prisma/client';
      class Store {
        #client = new PrismaClient();
        async load(ids: string[]) {
          for (const id of ids) {
            await this.#client.user.findUnique({ where: { id } });
          }
        }
      }`,
    ),
    ['prisma-query-in-loop:6'],
  );
});

test('a readonly property is recognised', () => {
  assert.deepEqual(ruleLines(storeLoop(''), storeFile('readonly ')), ['prisma-query-in-loop:6']);
});

test('a schema without models does not make an unlisted delegate a model', (context) => {
  const directory = tempProject(context, {
    'tsconfig.json': JSON.stringify({ include: ['index.ts'] }),
    'prisma/schema.prisma': 'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n',
    'index.ts': `${clientImport}export async function load(ids: string[]) {
  for (const id of ids) {
    await prisma.ghost.findUnique({ where: { id } });
  }
}
`,
  });
  const result = spawnSync(process.execPath, [bin, 'perf', '--engine', 'js', '--json', '--include-contextual'], {
    cwd: directory,
    encoding: 'utf8',
    env: { ...process.env, LOADWISE_NO_CACHE: '1' },
  });
  assert.ok(result.status === 0 || result.status === 1, result.stderr);
  const lines = JSON.parse(result.stdout)
    .findings.filter((finding: Finding) => finding.ruleId === 'prisma-query-in-loop')
    .map((finding: Finding) => finding.line);
  assert.deepEqual(lines, []);
});

test('a client explicitly widened to any is not recognised from its construction', () => {
  assert.deepEqual(
    ruleLines(`import { PrismaClient } from '@prisma/client';
      const prisma = new PrismaClient() as any;
      export async function load(ids: string[]) {
        for (const id of ids) {
          await prisma.user.findUnique({ where: { id } });
        }
      }`),
    [],
  );
});

test('a client widened to any through an alias is not recognised', () => {
  assert.deepEqual(
    ruleLines(`import { PrismaClient } from '@prisma/client';
      const original = new PrismaClient();
      const prisma = original as any;
      export async function load(ids: string[]) {
        for (const id of ids) {
          await prisma.ghost.findUnique({ where: { id } });
        }
      }`),
    [],
  );
});

test('a project with a generated client keeps its typed result', () => {
  const generated = {
    'node_modules/@prisma/client/index.d.ts': "export * from '.prisma/client';",
    'node_modules/.prisma/client/index.d.ts': `// This is code generated by Prisma
      export interface UserDelegate { findUnique(args: object): Promise<{ id: string } | null>; }
      export declare class PrismaClient { user: UserDelegate }`,
  };
  const loop = `${clientImport}export async function load(ids: string[]) {
      for (const id of ids) {
        await prisma.user.findUnique({ where: { id } });
        await prisma.ghost.findUnique({ where: { id } });
      }
    }`;
  assert.deepEqual(ruleLines(loop, generated), ['prisma-query-in-loop:5']);
});

// Each Prisma rule asks `prismaModelName` whether a call is a delegate call, so one verified client
// enables them all. Every case below reports without a generated client.
const ruleCases: Record<string, string> = {
  'unbounded-list-query':
    'export async function list(req: { body: { ids: number[] } }, res: { json(value: unknown): void }) { res.json(await prisma.user.findMany({ where: { id: { in: req.body.ids } } })); }',
  'prisma-count-for-existence': 'export const exists = async () => (await prisma.user.count()) > 0;',
  'orm-deep-offset':
    'export async function list(req: { query: { page?: string } }, res: { json(value: unknown): void }) { const page = Number(req.query.page) || 1; res.json(await prisma.user.findMany({ skip: (page - 1) * 20, take: 20 })); }',
  'find-then-create-race':
    'export async function up(email: string) { const found = await prisma.user.findFirst({ where: { email } }); if (!found) return prisma.user.create({ data: { email } }); return found; }',
  'prisma-count-materialization': 'export async function f() { return (await prisma.user.findMany()).length; }',
};

for (const [ruleId, body] of Object.entries(ruleCases)) {
  test(`ungenerated Prisma client: ${ruleId} fires`, () => {
    assert.ok(
      lint(clientImport + body).some((finding) => finding.ruleId === ruleId),
      ruleId,
    );
  });
  test(`unverified client: ${ruleId} stays silent`, () => {
    assert.deepEqual(
      lint(`const prisma = {} as any;\n${body}`).map((finding) => finding.ruleId),
      [],
    );
  });
}
