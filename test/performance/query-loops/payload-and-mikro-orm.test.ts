import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { analyzeFile } from '../../../lib/performance/analyze.js';
import { tempProject } from '../../shared/temp-project.js';
import { lint } from '../helpers.js';
import type { Finding } from '../../../lib/shared/types.js';
import type { FileMap } from '../../types/project-files.js';

function rule(findings: Finding[], ruleId: string) {
  return findings.filter((finding: Finding) => finding.ruleId === ruleId);
}

function analyzeInTempProject(
  context: test.TestContext,
  files: FileMap,
  entry = 'src/hierarchy/resolve.ts',
): Finding[] {
  const root = tempProject(context, files);
  const file = path.join(root, entry);
  const program = ts.createProgram([file], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true,
    types: [],
  });
  const parsed = program.getSourceFile(file);
  assert.ok(parsed);
  return analyzeFile(program, parsed);
}

function payloadPackageFiles(packageName: string): FileMap {
  return {
    'package.json': JSON.stringify({ name: packageName }),
    'src/database/types.ts': `
      export type FindOne = (args: { collection: string; where: object }) => Promise<object | null>;
      export type Find = (args: { collection: string; where?: object }) => Promise<{ docs: object[] }>;
      export type Connect = () => Promise<void>;
      export interface BaseDatabaseAdapter {
        findOne: FindOne;
        find: Find;
        connect?: Connect;
      }
    `,
    'src/collections/operations/findByID.ts': `
      import type { BasePayload } from '../../index.js';
      export async function findByIDOperation(args: { id: string; collection: string; payload: BasePayload }) {
        const { payload, collection, id } = args;
        if (collection === 'skip') return null;
        if (!id) return null;
        const doc = await payload.db.findOne({ collection, where: { id } });
        if (!doc) return null;
        return doc;
      }
    `,
    'src/collections/operations/local/findByID.ts': `
      import type { BasePayload } from '../../../index.js';
      import { findByIDOperation } from '../findByID.js';
      export async function findByIDLocal(payload: BasePayload, options: { id: string; collection: string }) {
        return findByIDOperation({ ...options, payload });
      }
    `,
    'src/index.ts': `
      import type { BaseDatabaseAdapter } from './database/types.js';
      import { findByIDLocal } from './collections/operations/local/findByID.js';
      export class BasePayload {
        db!: BaseDatabaseAdapter;
        findByID = async (options: { id: string; collection: string }) => {
          return findByIDLocal(this, options);
        };
        find = async (options: { collection: string; where?: object }) => {
          return this.db.find(options);
        };
        connect = async () => {
          return this.db.connect?.();
        };
      }
    `,
  };
}

test('service-query-in-loop: Payload Local API findByID -> BaseDatabaseAdapter.findOne is detected in payload source', (context) => {
  const source = `
    import type { BasePayload } from '../index.js';
    export async function validateHierarchy(payload: BasePayload, ids: string[]) {
      for (const id of ids) {
        await payload.findByID({ id, collection: 'pages' });
      }
    }
  `;
  const findings = rule(
    analyzeInTempProject(context, { ...payloadPackageFiles('payload'), 'src/hierarchy/resolve.ts': source }),
    'service-query-in-loop',
  );
  assert.equal(findings.length, 1);
  assert.match(findings[0].message, /db\.findOne/);
});

test('service-query-in-loop: Payload connect() and chunked find() stay quiet, and non-payload BaseDatabaseAdapter stays quiet', (context) => {
  const source = `
    import type { BasePayload } from '../index.js';
    export async function run(payload: BasePayload, ids: string[], chunks: string[][]) {
      for (const _id of ids) {
        await payload.connect();
      }
      for (const chunk of chunks) {
        await payload.find({ collection: 'pages', where: { id: { in: chunk } } });
      }
    }
  `;
  assert.equal(
    rule(
      analyzeInTempProject(context, { ...payloadPackageFiles('payload'), 'src/hierarchy/resolve.ts': source }),
      'service-query-in-loop',
    ).length,
    0,
  );

  const nonPayloadSource = `
    import type { BasePayload } from '../index.js';
    export async function validateHierarchy(payload: BasePayload, ids: string[]) {
      for (const id of ids) {
        await payload.findByID({ id, collection: 'pages' });
      }
    }
  `;
  assert.equal(
    rule(
      analyzeInTempProject(context, {
        ...payloadPackageFiles('other-app'),
        'src/hierarchy/resolve.ts': nonPayloadSource,
      }),
      'service-query-in-loop',
    ).length,
    0,
  );
});

test('orm-query-in-loop: MikroORM SqlEntityManager via getActiveManager<SqlEntityManager> is detected when types are missing', () => {
  const source = `
    import { SqlEntityManager } from '@medusajs/framework/mikro-orm/postgresql';
    class BaseRepo {
      getActiveManager<T>(_ctx: object): any { return {}; }
    }
    export class CategoryRepo extends BaseRepo {
      async softDelete(ids: string[], chunks: string[][], ctx: object) {
        const manager = super.getActiveManager<SqlEntityManager>(ctx);
        await Promise.all(ids.map(async (id) => manager.findOne('ProductCategory', { id })));
        for (const chunk of chunks) await manager.find('ProductCategory', { id: chunk });
        for (const id of ids) manager.getReference('ProductCategory', id);
      }
    }
  `;
  const findings = rule(lint(source), 'orm-query-in-loop');
  assert.equal(findings.length, 1);
  assert.equal(findings[0].line, 9);
  assert.match(findings[0].message, /^MikroORM\.findOne\(\)/);
});

test('service-query-in-loop: helper wrapping untyped MikroORM EntityManager is detected, unrelated SqlEntityManager stays quiet', () => {
  const helperFiles = (pkg: string): FileMap => ({
    'categories.ts': `
      import { SqlEntityManager } from '${pkg}';
      export class Categories {
        constructor(private manager: SqlEntityManager) {}
        async load(id: string) { return this.manager.findOne('ProductCategory', { id }); }
        reference(id: string) { return this.manager.getReference('ProductCategory', id); }
      }
    `,
  });
  const caller = (method: string) => `
    import { Categories } from './categories.js';
    export async function run(categories: Categories, ids: string[]) {
      for (const id of ids) await categories.${method}(id);
    }
  `;
  assert.equal(rule(lint(caller('load'), helperFiles('@mikro-orm/postgresql')), 'service-query-in-loop').length, 1);
  assert.equal(
    rule(lint(caller('reference'), helperFiles('@mikro-orm/postgresql')), 'service-query-in-loop').length,
    0,
  );
  assert.equal(rule(lint(caller('load'), helperFiles('@acme/in-memory')), 'service-query-in-loop').length, 0);
});
