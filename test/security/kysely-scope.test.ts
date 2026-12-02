import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateQueryPolicy } from '../../lib/performance/query-loops/query-policy.js';
import { lint } from './helpers.js';

const policyInput = { kyselyScopes: { invoice: { field: 'organizationId', from: '@app/auth', export: 'requireOrg' } } };
const files = {
  'node_modules/@app/auth/index.d.ts': 'export declare function requireOrg(): string;',
  'node_modules/kysely/index.d.ts': `
    export declare class Kysely<DB> {
      selectFrom(table: keyof DB): SelectQueryBuilder;
    }
    export declare class SelectQueryBuilder {
      selectAll(): this;
      select(columns: string | string[] | (() => string)): this;
      where(...expression: unknown[]): this;
      execute(): Promise<object[]>;
    }
  `,
};

test('Kysely policy distinguishes unscoped reads from ambiguous query construction', () => {
  const policy = validateQueryPolicy(policyInput);
  const source = `import { Kysely } from 'kysely';
import { requireOrg } from '@app/auth';
declare const db: Kysely<{invoice: object; publicData: object}>;
declare const fake: { selectFrom(table: string): { selectAll(): { execute(): void } } };
declare const dynamicTable: 'invoice' | 'publicData';
db.selectFrom('invoice').selectAll().where('organizationId', '=', requireOrg()).execute();
db.selectFrom('invoice').selectAll().execute();
db.selectFrom('invoice').selectAll().where('organizationId', '=', 'fixed').execute();
fake.selectFrom('invoice').selectAll().execute();
db.selectFrom('publicData').selectAll().execute();
db.selectFrom('invoice').selectAll().where(() => true).execute();
db.selectFrom(dynamicTable).selectAll().execute();
const builder = db.selectFrom('invoice').selectAll();
builder.execute();
db.selectFrom('invoice').select(['id', 'invoice.name']).where('invoice.organizationId', '=', requireOrg()).execute();
db.selectFrom('invoice').select(() => 'id').where('organizationId', '=', requireOrg()).execute();
`;
  const found = lint(source, files, policy).filter(({ ruleId }) => ruleId === 'kysely-scope-unverified');
  assert.deepEqual(
    found.map(({ line, contextualReason }) => [line, Boolean(contextualReason)]),
    [
      [7, false],
      [8, false],
      [11, true],
      [12, true],
      [14, true],
      [16, true],
    ],
  );
});

test('Kysely scope policy rejects unstable identifiers and incomplete policy entries', () => {
  assert.throws(
    () => validateQueryPolicy({ kyselyScopes: { invoice: { field: 'scope.id' } } }),
    /Invalid kyselyScopes/,
  );
});
