import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { packagePath } from '../../lib/shared/package-root.js';
import { tempProject } from './temp-project.js';

function vendorFixture(context: test.TestContext, secondaryVersion: string) {
  const sourceVersion = '7.2.0-beta';
  const root = tempProject(context, {
    'package.json': JSON.stringify({
      type: 'module',
      optionalDependencies: {
        '@typescript/typescript-linux-x64': sourceVersion,
        '@typescript/typescript-win32-x64': secondaryVersion,
      },
    }),
    'upstream/package.json': JSON.stringify({
      name: 'typescript',
      version: sourceVersion,
      exports: {
        './sync': './sync.js',
        './ast': './ast.js',
        './ast/is': './ast/is.js',
        './ast/utils': './ast/utils.js',
        './fs': './fs.js',
      },
    }),
    'upstream/LICENSE': 'license',
    'upstream/NOTICE.txt': 'notice',
    'upstream/vendor/vscode-jsonrpc/License.txt': 'license',
    'upstream/sync.js': 'export const sync = true;',
    'upstream/ast.js': '',
    'upstream/ast/is.js': '',
    'upstream/ast/utils.js': '',
    'upstream/fs.js': '',
    'lib/performance/vendor/typescript/preserve.txt': 'existing vendor file',
    'dist/scripts/vendor-native.js': fs.readFileSync(packagePath('dist/scripts/vendor-native.js'), 'utf8'),
    'dist/lib/shared/package-root.js': fs.readFileSync(packagePath('dist/lib/shared/package-root.js'), 'utf8'),
  });
  fs.symlinkSync(
    packagePath('node_modules'),
    path.join(root, 'node_modules'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  return {
    destination: path.join(root, 'lib/performance/vendor/typescript'),
    run: () =>
      spawnSync(process.execPath, [path.join(root, 'dist/scripts/vendor-native.js'), path.join(root, 'upstream')], {
        encoding: 'utf8',
      }),
  };
}

test('vendoring derives the expected source version from consistent native package pins', (context) => {
  const fixture = vendorFixture(context, '7.2.0-beta');
  const run = fixture.run();
  assert.equal(run.status, 0, run.stderr);
  assert.equal(fs.readFileSync(path.join(fixture.destination, 'sync.js'), 'utf8'), 'export const sync = true;');
});

test('vendoring rejects mismatched platform pins before changing the existing vendor directory', (context) => {
  const fixture = vendorFixture(context, '7.3.0-beta');
  const run = fixture.run();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /native compiler platform pins disagree/i);
  assert.match(run.stderr, /typescript-linux-x64@7\.2\.0-beta/);
  assert.match(run.stderr, /typescript-win32-x64@7\.3\.0-beta/);
  assert.equal(fs.readFileSync(path.join(fixture.destination, 'preserve.txt'), 'utf8'), 'existing vendor file');
});
