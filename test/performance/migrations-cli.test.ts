import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { describe, test } from 'node:test';
import { tempDirectory } from '../shared/temp-project.js';
import type { TestContext } from 'node:test';
import type { Finding } from '../../lib/shared/types.js';

const CLI = path.join(import.meta.dirname, '..', '..', 'lib', 'performance', 'migrations', 'cli.js');
const RUNNER = `import(require('node:url').pathToFileURL(${JSON.stringify(CLI)}).href).then((m) => m.run(process.argv.slice(1))).then((code) => { process.exitCode = code; });`;
// A database URL that cannot resolve: the checks must succeed without ever using it.
const SENTINEL_DATABASE_URL = 'postgres://sentinel:sentinel@sentinel.invalid:1/never';
const OLD_MIGRATION = 'prisma/migrations/20240101_init/migration.sql';
const NEW_MIGRATION = 'prisma/migrations/20240102_index/migration.sql';

function temporaryProject(context: TestContext) {
  const root = tempDirectory(context, 'loadwise-migrations-cli-');
  write(root, 'package.json', '{"dependencies":{"@prisma/client":"6"}}');
  write(root, 'prisma/schema.prisma', '');
  write(root, 'prisma/migrations/migration_lock.toml', 'provider = "postgresql"\n');
  write(root, OLD_MIGRATION, "SET lock_timeout = '5s';\nALTER TABLE orders DROP COLUMN legacy;\n");
  return root;
}

function write(root: string, name: string, text: string) {
  fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
  fs.writeFileSync(path.join(root, name), text);
}

function migrations(cwd: string, ...args: string[]) {
  const result = spawnSync(process.execPath, ['-e', RUNNER, '--', ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: SENTINEL_DATABASE_URL },
    timeout: 60_000,
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('loadwise rel migrations', () => {
  test('SQLite reports unprotected rebuilds and unsupported syntax without PostgreSQL lock findings', (context) => {
    const root = tempDirectory(context, 'loadwise-sqlite-migration-');
    const files = ['01-fresh.sql', '02-destructive.sql', '03-safe.sql', '04-filtered.sql', '05-unsupported.sql'];
    write(
      root,
      files[0],
      'CREATE TABLE "Seed table" (id INTEGER PRIMARY KEY);\nCREATE INDEX seed_id ON "Seed table"(id);\n',
    );
    write(root, files[1], 'CREATE TABLE new_old (id INTEGER);\nDROP TABLE old;\nALTER TABLE new_old RENAME TO old;\n');
    write(
      root,
      files[2],
      [
        'PRAGMA foreign_keys = OFF;',
        'BEGIN IMMEDIATE;',
        'CREATE TABLE [new items] (id INTEGER PRIMARY KEY, value TEXT);',
        'INSERT INTO [new items] (id, value) SELECT id, value FROM "items";',
        'DROP TABLE "items";',
        'ALTER TABLE [new items] RENAME TO "items";',
        'PRAGMA foreign_key_check;',
        'COMMIT;',
      ].join('\n'),
    );
    write(
      root,
      files[3],
      [
        'PRAGMA foreign_keys = OFF;',
        'BEGIN;',
        'CREATE TABLE copy (id INTEGER);',
        'INSERT INTO copy SELECT id FROM detail WHERE id > 0;',
        'DROP TABLE detail;',
        'ALTER TABLE copy RENAME TO detail;',
        'COMMIT;',
      ].join('\n'),
    );
    write(
      root,
      files[4],
      'ALTER TABLE orders ALTER COLUMN amount SET NOT NULL;\nCREATE INDEX CONCURRENTLY index_name ON orders (amount);\n',
    );
    const result = migrations(root, '--dialect', 'sqlite', '--json', ...files);
    assert.equal(result.code, 1, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.scannedFiles, files.length);
    assert.deepEqual(
      report.findings.map(({ file, line, ruleId }: Finding) => [file, line, ruleId]),
      [
        ['02-destructive.sql', 2, 'migration-breaking-drop'],
        ['04-filtered.sql', 5, 'migration-breaking-drop'],
        ['05-unsupported.sql', 1, 'migration-unparsed'],
        ['05-unsupported.sql', 2, 'migration-unparsed'],
      ],
    );
  });

  test('SQLite rebuilds need foreign keys disabled before the transaction and a direct column copy', (context) => {
    const root = tempDirectory(context, 'loadwise-sqlite-rebuild-');
    const cases = [
      { name: 'enabled', before: ['PRAGMA foreign_keys = ON;'], inside: [], projection: 'value' },
      { name: 'unknown', before: [], inside: [], projection: 'value' },
      { name: 'inside', before: [], inside: ['PRAGMA foreign_keys = OFF;'], projection: 'value' },
      {
        name: 're-enabled',
        before: ['PRAGMA foreign_keys = OFF;', 'PRAGMA foreign_keys = ON;'],
        inside: [],
        projection: 'value',
      },
      { name: 'literal', before: ['PRAGMA foreign_keys = OFF;'], inside: [], projection: 'NULL' },
      { name: 'current-time', before: ['PRAGMA foreign_keys = OFF;'], inside: [], projection: 'CURRENT_TIMESTAMP' },
      { name: 'disabled', before: ['PRAGMA foreign_keys = OFF;'], inside: [], projection: 'value' },
      { name: 'quoted', before: ['PRAGMA foreign_keys(0);'], inside: [], projection: '"null"' },
    ];
    for (const { name, before, inside, projection } of cases) {
      write(
        root,
        `${name}.sql`,
        [
          ...before,
          'BEGIN;',
          ...inside,
          'CREATE TABLE replacement (value TEXT);',
          `INSERT INTO replacement SELECT ${projection} FROM original;`,
          'DROP TABLE original;',
          'ALTER TABLE replacement RENAME TO original;',
          'COMMIT;',
        ].join('\n'),
      );
    }
    const result = migrations(root, '--dialect', 'sqlite', '--json', ...cases.map(({ name }) => `${name}.sql`));
    assert.equal(result.code, 1, result.stderr);
    const findings: Finding[] = JSON.parse(result.stdout).findings;
    assert.deepEqual(
      findings.map(({ file, ruleId }) => [file, ruleId]).sort(),
      ['current-time', 'enabled', 'inside', 'literal', 're-enabled', 'unknown'].map((name) => [
        `${name}.sql`,
        'migration-breaking-drop',
      ]),
    );
  });

  test('SQLite restores table identities on rollback and keeps changes after commit', (context) => {
    const root = tempDirectory(context, 'loadwise-sqlite-rollback-');
    const statements = [
      'CREATE TABLE scratch (id INTEGER);',
      'BEGIN;',
      'ALTER TABLE scratch RENAME TO moved_scratch;',
      'ALTER TABLE orders RENAME TO previous_orders;',
      'CREATE TABLE orders (id INTEGER);',
      'ROLLBACK;',
      'DROP TABLE scratch;',
      'DROP TABLE orders;',
      'BEGIN;',
      'CREATE TABLE pending (id INTEGER);',
      'COMMIT;',
      'DROP TABLE pending;',
    ];
    write(root, 'rollback.sql', statements.join('\n'));
    const result = migrations(root, '--dialect', 'sqlite', '--json', 'rollback.sql');
    assert.equal(result.code, 1, result.stderr);
    const findings: Finding[] = JSON.parse(result.stdout).findings;
    assert.deepEqual(
      findings.map(({ line, ruleId }) => [line, ruleId]),
      [[8, 'migration-breaking-drop']],
    );
  });

  test('SQLite source migrations use driver hints and report their SQL location', (context) => {
    const root = tempDirectory(context, 'loadwise-sqlite-code-migration-');
    write(root, 'package.json', '{"dependencies":{"better-sqlite3":"12","typeorm":"0.3"}}');
    write(
      root,
      'migrations/170001-DropOld.ts',
      [
        'export class DropOld170001 {',
        '  async up(queryRunner) {',
        "    await queryRunner.query('ALTER TABLE orders DROP COLUMN legacy;');",
        '  }',
        '}',
      ].join('\n'),
    );
    const result = migrations(root, '--json');
    assert.equal(result.code, 1, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.scannedFiles, 1);
    assert.deepEqual(
      report.findings.map(({ line, ruleId }: Finding) => [line, ruleId]),
      [[3, 'migration-breaking-drop']],
    );
  });

  test('SQLite rebuilds with a conflict policy that can skip rows still report the original drop', (context) => {
    const root = tempDirectory(context, 'loadwise-sqlite-conflict-');
    const file = 'rebuild.sql';
    write(
      root,
      file,
      [
        'PRAGMA foreign_keys = OFF;',
        'BEGIN;',
        'CREATE TABLE backup (value TEXT UNIQUE ON /* keep migration readable */ CONFLICT IGNORE);',
        'INSERT INTO backup SELECT value FROM original;',
        'DROP TABLE original;',
        'ALTER TABLE backup RENAME TO original;',
        'COMMIT;',
      ].join('\n'),
    );
    const result = migrations(root, '--dialect', 'sqlite', '--json', file);
    assert.equal(result.code, 1, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.deepEqual(
      report.findings.map(({ line, ruleId }: Finding) => [line, ruleId]),
      [[5, 'migration-breaking-drop']],
    );
  });
  test('migration text reports sanitize file names and JSON preserves them', (context) => {
    const root = temporaryProject(context);
    const file = 'prisma/migrations/20240102_\u007f/migration.sql';
    write(root, file, 'CREATE INDEX orders_id_idx ON orders (id);\n');
    const text = migrations(root);
    assert.equal(text.code, 1);
    assert.ok(text.stdout.includes(file.replace('\u007f', '\uFFFD')));
    const json = migrations(root, '--json');
    assert.ok(JSON.parse(json.stdout).findings.some((finding: Finding) => finding.file === file));
  });

  test('without a baseline every migration is enforced, with one stderr hint', (context) => {
    const root = temporaryProject(context);
    const { code, stdout, stderr } = migrations(root);
    assert.equal(code, 1);
    assert.match(
      stdout,
      /^prisma\/migrations\/20240101_init\/migration\.sql:2:\d+ \[migration-breaking-drop #[0-9a-f]{12}\] /m,
    );
    assert.match(stdout, /1 migration file\(s\) checked, 1 finding\(s\)\./);
    assert.equal(stderr.trim().split('\n').length, 1);
    assert.match(stderr, /All 1 migration file\(s\) are enforced\. Run `loadwise rel migrations --write-baseline`/);
  });

  test('--write-baseline accepts existing files; only new ones fail; old findings are contextual', (context) => {
    const root = temporaryProject(context);
    const written = migrations(root, '--write-baseline');
    assert.equal(written.code, 0);
    assert.match(written.stdout, /Wrote 1 migration file\(s\) to loadwise.migrations-baseline\.json\./);

    const accepted = migrations(root);
    assert.equal(accepted.code, 0);
    assert.equal(accepted.stderr, '');
    assert.match(accepted.stdout, /0 finding\(s\)\.\n1 contextual finding\(s\) available with --include-contextual\./);

    write(root, NEW_MIGRATION, 'CREATE INDEX orders_id_idx ON orders (id);\n');
    const { code, stdout } = migrations(root, '--json', '--include-contextual');
    assert.equal(code, 1);
    const result = JSON.parse(stdout);
    assert.equal(result.scannedFiles, 2);
    assert.equal(result.contextualFindingCount, 1);
    const byRule = Object.fromEntries(result.findings.map((finding: Finding) => [finding.ruleId, finding]));
    assert.equal(byRule['migration-breaking-drop'].contextualReason, 'Migration predates the baseline.');
    assert.equal(byRule['migration-index-not-concurrent'].file, NEW_MIGRATION);
    assert.equal(byRule['migration-index-not-concurrent'].contextualReason, undefined);
    assert.equal(typeof byRule['migration-index-not-concurrent'].example.after, 'string');

    const ignored = migrations(
      root,
      '--ignore',
      'migration-index-not-concurrent',
      '--ignore',
      'migration-missing-lock-timeout',
    );
    assert.equal(ignored.code, 0);
  });

  test('explicit paths are checked without discovery', (context) => {
    const root = temporaryProject(context);
    write(root, 'loose/add.sql', 'ALTER TABLE users ADD COLUMN state text NOT NULL;\n');
    const { code, stdout } = migrations(root, 'loose/add.sql', '--dialect', 'postgres', '--json');
    assert.equal(code, 1);
    const result = JSON.parse(stdout);
    assert.equal(result.scannedFiles, 1);
    assert.ok(result.findings.some((finding: Finding) => finding.ruleId === 'migration-not-null-without-default'));
  });

  test('helper modules next to code migrations are neither counted nor baselined', (context) => {
    const root = tempDirectory(context, 'loadwise-migrations-cli-');
    write(root, 'package.json', '{"dependencies":{"pg":"8","typeorm":"0.3"}}');
    write(
      root,
      'src/migrations/1700000000001-AddNote.ts',
      "export class AddNote1700000000001 { async up(queryRunner) { await queryRunner.query(\"SET lock_timeout = '5s'\"); await queryRunner.query('ALTER TABLE orders ADD COLUMN note text'); } }\n",
    );
    write(
      root,
      'src/migrations/support/lock-timeout.ts',
      'export async function withLockTimeout(queryRunner) { await queryRunner.query("SET lock_timeout = \'5s\'"); }\n',
    );
    const { stdout } = migrations(root, '--json');
    assert.equal(JSON.parse(stdout).scannedFiles, 1);
    const written = migrations(root, '--write-baseline');
    assert.match(written.stdout, /Wrote 1 migration file\(s\)/);
  });

  test('invalid input exits 2', (context) => {
    const root = temporaryProject(context);
    const unknownRule = migrations(root, '--ignore', 'no-such-rule');
    assert.equal(unknownRule.code, 2);
    assert.match(unknownRule.stderr, /Unknown migration rule: no-such-rule/);
    assert.equal(migrations(root, '--dialect', 'turso').code, 2);
    assert.equal(migrations(root, '--baseline', 'missing.json').code, 2);
    assert.equal(migrations(root, '--write-baseline', '--changed-since', 'main').code, 2);
    assert.equal(migrations(root, '--unknown-flag').code, 2);
  });

  test('--changed-since with an unresolvable ref exits 2 with the fetch hint', (context) => {
    const root = temporaryProject(context);
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
        cwd: root,
        stdio: 'ignore',
      });
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    const missing = migrations(root, '--changed-since', 'origin/main');
    assert.equal(missing.code, 2);
    assert.match(missing.stderr, /fetch full history/);
    assert.equal(migrations(root, '--changed-since=--output=x').code, 2);

    write(root, NEW_MIGRATION, "SET lock_timeout = '5s';\nDROP TABLE orders;\n");
    const { code, stdout } = migrations(root, '--changed-since', 'main', '--json');
    assert.equal(code, 1);
    const result = JSON.parse(stdout);
    assert.deepEqual(
      result.findings.map((finding: Finding) => [finding.file, finding.ruleId]),
      [[NEW_MIGRATION, 'migration-breaking-drop']],
    );
    assert.equal(result.contextualFindingCount, 1);
  });

  test('--help prints usage and exits 0', (context) => {
    const { code, stdout } = migrations(temporaryProject(context), '--help');
    assert.equal(code, 0);
    assert.match(stdout, /^Usage:\n {2}loadwise rel migrations /);
  });
});
