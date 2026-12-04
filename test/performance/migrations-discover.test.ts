import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { tempDirectory } from '../shared/temp-project.js';
import type { TestContext } from 'node:test';

import { collectPaths, discoverMigrations } from '../../lib/performance/migrations/discover.js';
import type { FileMap } from '../types/project-files.js';
import type { MigrationFile } from '../../lib/performance/types/migration-files.js';

function project(context: TestContext, files: FileMap) {
  const directory = tempDirectory(context, 'loadwise-migrations-');
  for (const [name, contents] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(directory, name)), { recursive: true });
    fs.writeFileSync(path.join(directory, name), contents);
  }
  return directory;
}

const relative = (root: string, files: readonly MigrationFile[]) =>
  files.map((file) => [path.relative(root, file.path).split(path.sep).join('/'), file.framework, file.dialect]);

describe('migration discovery', () => {
  test('Prisma migrations with the dialect from migration_lock.toml', (context) => {
    const root = project(context, {
      'package.json': '{"dependencies":{"@prisma/client":"6"}}',
      'prisma/schema.prisma': '',
      'prisma/migrations/migration_lock.toml': 'provider = "postgresql"\n',
      'prisma/migrations/20240102_b/migration.sql': 'SELECT 1;',
      'prisma/migrations/20240101_a/migration.sql': 'SELECT 1;',
    });
    assert.deepEqual(relative(root, discoverMigrations(root).files), [
      ['prisma/migrations/20240101_a/migration.sql', 'prisma', 'postgres'],
      ['prisma/migrations/20240102_b/migration.sql', 'prisma', 'postgres'],
    ]);
  });

  test('discovers SQLite migrations at the Prisma schema location from package.json', (context) => {
    const root = project(context, {
      'package.json': '{"prisma":{"schema":"db/schema.prisma"}}',
      'db/migrations/migration_lock.toml': 'provider = "sqlite"\n',
      'db/migrations/1_a/migration.sql': 'SELECT 1;',
    });
    const result = discoverMigrations(root);
    assert.deepEqual(relative(root, result.files), [['db/migrations/1_a/migration.sql', 'prisma', 'sqlite']]);
    assert.deepEqual(result.skipped, []);
  });

  test('does not infer SQLite migration behavior from a hosted Turso dialect', (context) => {
    const root = project(context, {
      'drizzle.config.ts': "export default defineConfig({ dialect: 'turso', out: './migrations' });",
      'migrations/0000_init.sql': 'CREATE TABLE data (id INTEGER);',
    });
    assert.deepEqual(discoverMigrations(root).files, []);
    assert.deepEqual(discoverMigrations(root).skipped, ['drizzle turso']);
  });

  test('Drizzle out folder and dialect come from the config, read without executing it', (context) => {
    const root = project(context, {
      'drizzle.config.ts': "export default defineConfig({ dialect: 'mysql', out: './db/out', schema: './s.ts' });",
      'db/out/0001_b.sql': 'SELECT 1;',
      'db/out/0000_a.sql': 'SELECT 1;',
      'db/out/meta/_journal.json': '{}',
    });
    assert.deepEqual(relative(root, discoverMigrations(root).files), [
      ['db/out/0000_a.sql', 'drizzle', 'mysql'],
      ['db/out/0001_b.sql', 'drizzle', 'mysql'],
    ]);
  });

  test('migrations folders skip dependencies, build output, dot folders and test files', (context) => {
    const root = project(context, {
      'package.json': '{"dependencies":{"pg":"8","typeorm":"0.3"}}',
      'src/database/migrations/2-B.ts': '',
      'src/database/migrations/10-C.ts': '',
      'src/database/migrations/1-A.ts': '',
      'src/database/migrations/types.d.ts': '',
      'src/database/migrations/a.spec.ts': '',
      'src/database/migrations/b.db-spec.ts': '',
      'src/database/migrations/notes.md': '',
      'node_modules/lib/migrations/x.js': '',
      'dist/migrations/1-A.js': '',
      '.private/migrations/y.sql': '',
    });
    assert.deepEqual(relative(root, discoverMigrations(root).files), [
      ['src/database/migrations/1-A.ts', 'code', 'postgres'],
      ['src/database/migrations/2-B.ts', 'code', 'postgres'],
      ['src/database/migrations/10-C.ts', 'code', 'postgres'],
    ]);
  });

  test('knexfile and .sequelizerc name migration folders', (context) => {
    const root = project(context, {
      'package.json': '{"dependencies":{"mysql2":"3"}}',
      'knexfile.js': "module.exports = { client: 'mysql2', migrations: { directory: './db/knex' } };",
      '.sequelizerc': "module.exports = { 'migrations-path': path.resolve('db', 'sequelize') };",
      'db/knex/001_a.js': '',
      'db/sequelize/002_b.cjs': '',
    });
    assert.deepEqual(relative(root, discoverMigrations(root).files), [
      ['db/knex/001_a.js', 'code', 'mysql'],
      ['db/sequelize/002_b.cjs', 'code', 'mysql'],
    ]);
  });

  test('ambiguous or unknown dialects ask for --dialect; --dialect overrides', (context) => {
    const both = project(context, {
      'package.json': '{"dependencies":{"pg":"8","mysql2":"3"}}',
      'migrations/1.sql': 'SELECT 1;',
    });
    assert.throws(() => discoverMigrations(both), /--dialect postgres, mysql, sqlite, or sqlserver/);
    assert.equal(discoverMigrations(both, { dialect: 'mysql' }).files[0].dialect, 'mysql');
  });

  test('a SQLite driver next to a Postgres or MySQL driver keeps the server dialect and says so', (context) => {
    for (const [dependencies, dialect] of [
      [{ dependencies: { knex: '3', pg: '8', sqlite3: '5' } }, 'postgres'],
      [{ devDependencies: { pg: '8', 'better-sqlite3': '12' } }, 'postgres'],
      [{ dependencies: { mysql2: '3', 'better-sqlite3': '12' } }, 'mysql'],
    ] as const) {
      const root = project(context, {
        'package.json': JSON.stringify(dependencies),
        'migrations/1.js': 'exports.up = () => {};',
      });
      const discovered = discoverMigrations(root);
      assert.deepEqual(relative(root, discovered.files), [['migrations/1.js', 'code', dialect]]);
      assert.deepEqual(discovered.notes, [
        `Checked migrations as ${dialect}: package.json lists a ${dialect} driver and a SQLite driver. Pass --dialect sqlite to check them as SQLite.`,
      ]);
      const explicit = discoverMigrations(root, { dialect: 'sqlite' });
      assert.equal(explicit.files[0].dialect, 'sqlite');
      assert.deepEqual(explicit.notes, []);
    }
  });

  test('a production SQL Server driver does not resolve ambiguity with another production server', (context) => {
    const root = project(context, {
      'package.json': '{"dependencies":{"pg":"8","mssql":"11"},"devDependencies":{"better-sqlite3":"12"}}',
      'migrations/1.sql': 'SELECT 1;',
    });
    assert.throws(() => discoverMigrations(root), /multiple migration dialects/);
    assert.equal(discoverMigrations(root, { dialect: 'sqlserver' }).files[0].dialect, 'sqlserver');
  });

  test('a development-only SQLite driver does not mask a production migration dialect', (context) => {
    for (const [driver, dialect] of [
      ['pg', 'postgres'],
      ['mysql2', 'mysql'],
      ['mssql', 'sqlserver'],
    ]) {
      const root = project(context, {
        'package.json': JSON.stringify({
          dependencies: { [driver]: '1' },
          devDependencies: { 'better-sqlite3': '12' },
        }),
        'migrations/1.sql': 'SELECT 1;',
      });
      assert.deepEqual(relative(root, discoverMigrations(root).files), [['migrations/1.sql', 'sql', dialect]]);
    }
  });

  test('a development-only SQL Server driver does not mask production PostgreSQL or MySQL', (context) => {
    for (const [driver, dialect] of [
      ['pg', 'postgres'],
      ['mysql2', 'mysql'],
    ]) {
      const root = project(context, {
        'package.json': JSON.stringify({ dependencies: { [driver]: '1' }, devDependencies: { mssql: '11' } }),
        'migrations/1.sql': 'SELECT 1;',
      });
      assert.deepEqual(relative(root, discoverMigrations(root).files), [['migrations/1.sql', 'sql', dialect]]);
    }
  });

  test('a dev-only SQL Server driver remains behind existing SQLite or PostgreSQL hints', (context) => {
    const sqlite = project(context, {
      'package.json': '{"devDependencies":{"better-sqlite3":"12","mssql":"11"}}',
      'migrations/1.sql': 'SELECT 1;',
    });
    assert.deepEqual(relative(sqlite, discoverMigrations(sqlite).files), [['migrations/1.sql', 'sql', 'sqlite']]);

    const postgres = project(context, {
      'package.json': '{"devDependencies":{"mssql":"11"}}',
      'drizzle.config.ts': "export default { dialect: 'postgresql', out: './drizzle' };",
      'drizzle/1.sql': 'SELECT 1;',
      'migrations/1.sql': 'SELECT 1;',
    });
    assert.deepEqual(relative(postgres, discoverMigrations(postgres).files), [
      ['drizzle/1.sql', 'drizzle', 'postgres'],
      ['migrations/1.sql', 'sql', 'postgres'],
    ]);

    const sqlServer = project(context, {
      'package.json': '{"devDependencies":{"mssql":"11"}}',
      'migrations/1.sql': 'SELECT 1;',
    });
    assert.deepEqual(relative(sqlServer, discoverMigrations(sqlServer).files), [
      ['migrations/1.sql', 'sql', 'sqlserver'],
    ]);
  });

  test('SQL Server package metadata preserves ancestor driver and configured dialect hints', (context) => {
    const workspace = project(context, {
      'package.json': '{"dependencies":{"pg":"8"}}',
      'app/package.json': '{"devDependencies":{"mssql":"11"}}',
      'app/migrations/1.sql': 'SELECT 1;',
    });
    const app = path.join(workspace, 'app');
    assert.deepEqual(relative(app, discoverMigrations(app).files), [['migrations/1.sql', 'sql', 'postgres']]);

    const configured = project(context, {
      'package.json': '{"dependencies":{"mssql":"11"}}',
      'drizzle.config.ts': "export default { dialect: 'postgresql', out: './drizzle' };",
      'drizzle/1.sql': 'SELECT 1;',
      'migrations/1.sql': 'SELECT 1;',
    });
    assert.deepEqual(relative(configured, discoverMigrations(configured).files), [
      ['drizzle/1.sql', 'drizzle', 'postgres'],
      ['migrations/1.sql', 'sql', 'postgres'],
    ]);
  });

  test('explicit files and folders keep their framework', (context) => {
    const root = project(context, {
      'package.json': '{"dependencies":{"pg":"8"}}',
      'prisma/migrations/migration_lock.toml': 'provider = "postgresql"\n',
      'prisma/migrations/1_a/migration.sql': 'SELECT 1;',
      'loose/one.sql': 'SELECT 1;',
    });
    const result = collectPaths(['prisma/migrations/1_a/migration.sql', 'loose'], { cwd: root });
    assert.deepEqual(relative(root, result.files), [
      ['prisma/migrations/1_a/migration.sql', 'prisma', 'postgres'],
      ['loose/one.sql', 'sql', 'postgres'],
    ]);
    assert.throws(() => collectPaths(['missing.sql'], { cwd: root }), /does not exist/);
  });
});
