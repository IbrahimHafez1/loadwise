// Which migration statements count as applied schema for index-redundant-prefix: comments, rollback
// steps, re-created indexes and baseline dumps.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createTempDirectory, removeTempDirectory } from '../../shared/temp-project.js';
import { checkRedundantSchemaIndexes } from '../../../lib/performance/index-rules/redundant-indexes.js';
import type { FileMap } from '../../types/project-files.js';

function findingsOf(files: FileMap) {
  const root = createTempDirectory('loadwise-redundant-migrations-');
  try {
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ dependencies: { pg: '8.0.0' } }));
    for (const [name, contents] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      fs.writeFileSync(path.join(root, name), contents);
    }
    return checkRedundantSchemaIndexes(root).map(({ file, line, ruleId }) => [path.basename(file ?? ''), line, ruleId]);
  } finally {
    removeTempDirectory(root);
  }
}

test('migrations: an index inside a block comment is not schema', () => {
  const findings = findingsOf({
    'migrations/001-roles.ts': [
      "await createTable('role').withIndexOn('scopeSlug').withColumns(column('id').int);",
      '/*',
      " await createTable('role').withIndexOn('scopeslug', true);",
      '*/',
      '',
    ].join('\n'),
  });
  assert.deepEqual(findings, []);
});

test('migrations: an index in a line comment of a SQL file is not schema', () => {
  const findings = findingsOf({
    'migrations/001.sql': 'CREATE INDEX a_idx ON items (owner_id, kind);\n-- CREATE INDEX b_idx ON items (owner_id);\n',
  });
  assert.deepEqual(findings, []);
});

test('migrations: re-creating an index of the same name replaces it instead of duplicating itself', () => {
  const findings = findingsOf({
    'migrations/001.sql': 'CREATE INDEX items_created_at ON items (created_at);\n',
    'migrations/002.js': [
      'module.exports = {',
      '  async up(queryInterface) {',
      '    await queryInterface.sequelize.query(',
      '      \'CREATE INDEX IF NOT EXISTS "items_created_at" ON "items" ("created_at");\'',
      '    );',
      '  },',
      '};',
      '',
    ].join('\n'),
  });
  assert.deepEqual(findings, []);
});

test('migrations: statements in the down step do not count, and a DROP INDEX in up removes the index', () => {
  const findings = findingsOf({
    'migrations/001.sql': 'CREATE INDEX items_owner ON items (owner_id);\n',
    'migrations/002.js': [
      'module.exports = {',
      '  async up(queryInterface) {',
      '    await queryInterface.sequelize.query(',
      '      \'CREATE INDEX IF NOT EXISTS "items_owner_created" ON "items" ("owner_id", "created_at");\'',
      '    );',
      '    await queryInterface.sequelize.query(\'DROP INDEX IF EXISTS "items_owner";\');',
      '  },',
      '',
      '  async down(queryInterface) {',
      '    await queryInterface.sequelize.query(',
      '      \'CREATE INDEX IF NOT EXISTS "items_owner" ON "items" ("owner_id");\'',
      '    );',
      '  },',
      '};',
      '',
    ].join('\n'),
  });
  assert.deepEqual(findings, []);
});

test('migrations: a baseline dump replays before the dated migrations that change it', () => {
  const findings = findingsOf({
    'migrations/baseline/schema.sql': 'CREATE INDEX items_owner ON items (owner_id);\n',
    'migrations/20260101-narrow.js': [
      'module.exports = {',
      '  async up(queryInterface) {',
      '    await queryInterface.sequelize.query(',
      '      \'CREATE INDEX IF NOT EXISTS "items_owner_created" ON "items" ("owner_id", "created_at");\'',
      '    );',
      '    await queryInterface.sequelize.query(\'DROP INDEX IF EXISTS "items_owner";\');',
      '  },',
      '};',
      '',
    ].join('\n'),
  });
  assert.deepEqual(findings, []);
});

test('migrations: a real prefix index is still reported', () => {
  const findings = findingsOf({
    'migrations/001.sql': 'CREATE INDEX a_idx ON items (owner_id);\nCREATE INDEX b_idx ON items (owner_id, kind);\n',
  });
  assert.deepEqual(findings, [['001.sql', 1, 'index-redundant-prefix']]);
});

const favoritesInit = [
  'export class InitFavorites1700000000021 {',
  '  async up(queryRunner) {',
  '    await queryRunner.query(`CREATE INDEX "IDX_favorites_account_id" ON "favorites" ("account_id")`);',
  '    await queryRunner.query(`ALTER TABLE "favorites" ADD CONSTRAINT "UQ_favorites_account_item" UNIQUE ("account_id", "item_id")`);',
  '  }',
  '}',
  '',
].join('\n');

test('migrations: a later migration that drops the prefix index leaves nothing to report', () => {
  const findings = findingsOf({
    'src/migrations/1700000000021-InitFavorites.ts': favoritesInit,
    'src/migrations/1791000000000-RemoveRedundantFavoritesAccountIndex.ts': [
      'export class Remove1791000000000 {',
      '  async up(queryRunner) {',
      '    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_favorites_account_id"`);',
      '  }',
      '}',
      '',
    ].join('\n'),
  });
  assert.deepEqual(findings, []);
});

test('migrations: a drop that only appears in down() keeps the prefix index reported', () => {
  const findings = findingsOf({
    'src/migrations/1700000000021-InitFavorites.ts': favoritesInit,
    'src/migrations/1791000000000-Other.ts': [
      'export class Other1791000000000 {',
      '  async up(queryRunner) {',
      '    await queryRunner.query(`SELECT 1`);',
      '  }',
      '  async down(queryRunner) {',
      '    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_favorites_account_id"`);',
      '  }',
      '}',
      '',
    ].join('\n'),
  });
  assert.deepEqual(findings, [['1700000000021-InitFavorites.ts', 3, 'index-redundant-prefix']]);
});
