import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tempDirectory } from '../../shared/temp-project.js';
import { checkTsconfigStrictness } from '../../../lib/maintainability/quality/tsconfig-strict.js';
import type { TestContext } from 'node:test';

const TYPESCRIPT_5 = JSON.stringify({ devDependencies: { typescript: '^5.4.0' } });
const TYPESCRIPT_6 = JSON.stringify({ devDependencies: { typescript: '^6.0.0' } });

// Each fixture is its own repository, so the TypeScript lookup never climbs into the temp folder.
function findings(context: TestContext, files: Record<string, string>, scanRoot = ''): string[] {
  const root = tempDirectory(context, 'tsconfig-strict-family-');
  fs.mkdirSync(path.join(root, '.git'));
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  const configs = Object.keys(files)
    .filter((file) => file.endsWith('.json') && !file.endsWith('package.json') && file.startsWith(scanRoot))
    .map((file) => path.posix.relative(scanRoot, file));
  return checkTsconfigStrictness(path.join(root, scanRoot), configs).map(
    (finding) => `${finding.file}:${finding.line}`,
  );
}

test('tsconfig-strict-disabled flags a strict-family flag turned back off under strict mode', (context) => {
  const found = findings(context, {
    'a/tsconfig.json': '{ "compilerOptions": {\n "strict": true,\n "strictFunctionTypes": false } }',
    'b/tsconfig.json': '{ "compilerOptions": { "strict": true, "strictBindCallApply": false } }',
    'c/tsconfig.json': '{ "compilerOptions": { "strict": true, "noImplicitThis": false } }',
    'd/tsconfig.json': '{ "compilerOptions": { "strict": true, "strictBuiltinIteratorReturn": false } }',
    'e/base.json': '{ "compilerOptions": { "strict": true } }',
    'e/tsconfig.json': '{ "extends": "./base",\n "compilerOptions": { "useUnknownInCatchVariables": false } }',
    'f/loose.json': '{ "compilerOptions": { "strict": false } }',
    'f/strict.json': '{ "compilerOptions": { "strict": true } }',
    'f/tsconfig.json':
      '{ "extends": ["./loose.json", "./strict.json"],\n "compilerOptions": { "noImplicitThis": false } }',
  });
  assert.deepEqual(found.sort(), [
    'a/tsconfig.json:3',
    'b/tsconfig.json:1',
    'c/tsconfig.json:1',
    'd/tsconfig.json:1',
    'e/tsconfig.json:2',
    'f/tsconfig.json:2',
  ]);
});

test('tsconfig-strict-disabled leaves decorator and emit-only strict flags and unseen bases alone', (context) => {
  const found = findings(context, {
    'a/tsconfig.json': '{ "compilerOptions": { "strict": true, "strictPropertyInitialization": false } }',
    'b/tsconfig.json': '{ "compilerOptions": { "strict": true, "alwaysStrict": false } }',
    // A package base may or may not set strict; the scan cannot see it.
    'c/tsconfig.json': '{ "extends": "@tsconfig/strictest", "compilerOptions": { "strictFunctionTypes": false } }',
    'd/strict.json': '{ "compilerOptions": { "strict": true } }',
    'd/loose.json': '{ "compilerOptions": { "strict": false } }',
    'd/tsconfig.json':
      '{ "extends": ["./strict.json", "./loose.json"], "compilerOptions": { "noImplicitThis": false } }',
  });
  // The later base turns strict off, so the child's opt-out loosens nothing further.
  assert.deepEqual(found, []);
});

test('tsconfig-strict-disabled flags a missing strict when the project uses TypeScript before 6.0', (context) => {
  const found = findings(context, {
    'package.json': TYPESCRIPT_5,
    'tsconfig.json': '{\n  "compilerOptions": {\n    "target": "es2022"\n  }\n}',
    'packages/a/tsconfig.json': '{ "include": ["src"] }',
    'packages/b/base.json': '{ "compilerOptions": { "target": "es2022" } }',
    'packages/b/tsconfig.json': '{ "extends": "./base.json",\n "compilerOptions": { "outDir": "dist" } }',
    // Without strict, a strict-family opt-out is part of the same missing setting.
    'packages/c/tsconfig.json': '{ "compilerOptions": { "strictFunctionTypes": false } }',
    'packages/d/package.json': JSON.stringify({ name: 'd' }),
    'packages/d/node_modules/typescript/package.json': JSON.stringify({ version: '5.9.2' }),
    'packages/d/tsconfig.json': '{ "compilerOptions": {} }',
  });
  assert.deepEqual(found.sort(), [
    'packages/a/tsconfig.json:1',
    'packages/b/tsconfig.json:2',
    'packages/c/tsconfig.json:1',
    'packages/d/tsconfig.json:1',
    'tsconfig.json:2',
  ]);
});

test('tsconfig-strict-disabled reports an extended config that selects its own files, not its children', (context) => {
  const found = findings(context, {
    'package.json': TYPESCRIPT_5,
    'tsconfig.json': '{ "include": ["src"],\n "compilerOptions": { "target": "es2022" } }',
    'tsconfig.build.json': '{ "extends": "./tsconfig.json", "compilerOptions": { "outDir": "dist" } }',
    'tsconfig.test.json': '{ "extends": "./tsconfig.json", "include": ["src", "test"] }',
  });
  assert.deepEqual(found, ['tsconfig.json:2']);
});

test('tsconfig-strict-disabled takes the TypeScript version from the repository root of a scanned package', (context) => {
  const found = findings(
    context,
    {
      'package.json': TYPESCRIPT_5,
      'packages/a/package.json': JSON.stringify({ name: 'a' }),
      'packages/a/tsconfig.json': '{ "compilerOptions": { "target": "es2022" } }',
    },
    'packages/a',
  );
  assert.deepEqual(found, ['tsconfig.json:1']);
});

test('tsconfig-strict-disabled stays quiet when a missing strict may already be on', (context) => {
  const found = findings(context, {
    'six/package.json': TYPESCRIPT_6,
    'six/tsconfig.json': '{ "compilerOptions": { "target": "es2022" } }',
    'unknown/tsconfig.json': '{ "compilerOptions": { "target": "es2022" } }',
    'range/package.json': JSON.stringify({ devDependencies: { typescript: '>=5' } }),
    'range/tsconfig.json': '{ "compilerOptions": { "target": "es2022" } }',
    'installed/package.json': TYPESCRIPT_5,
    'installed/node_modules/typescript/package.json': JSON.stringify({ version: '6.0.3' }),
    'installed/tsconfig.json': '{ "compilerOptions": { "target": "es2022" } }',
  });
  assert.deepEqual(found, []);
});

test('tsconfig-strict-disabled skips bases, solution configs and explicit per-flag setups without strict', (context) => {
  const found = findings(context, {
    'package.json': TYPESCRIPT_5,
    'tsconfig.base.json': '{ "compilerOptions": { "target": "es2022" } }',
    'app/tsconfig.json': '{ "extends": "../tsconfig.base.json", "compilerOptions": { "strict": true } }',
    'tsconfig.json': '{ "files": [], "references": [{ "path": "./app" }] }',
    'lib/tsconfig.json': '{ "extends": "@tsconfig/node20", "compilerOptions": { "outDir": "dist" } }',
    'flags/tsconfig.json': '{ "compilerOptions": { "strictNullChecks": true, "noImplicitAny": true } }',
    'tsconfig.spec.json': '{ "compilerOptions": { "types": ["jest"] } }',
    'test/tsconfig.json': '{ "compilerOptions": {} }',
  });
  assert.deepEqual(found, []);
});

test('tsconfig-strict-disabled names the checks still off when strict false keeps the main two on', (context) => {
  const root = tempDirectory(context, 'tsconfig-strict-partial-');
  fs.mkdirSync(path.join(root, '.git'));
  fs.writeFileSync(path.join(root, 'base.json'), '{ "compilerOptions": { "noImplicitAny": true } }');
  fs.writeFileSync(
    path.join(root, 'tsconfig.json'),
    '{ "extends": "./base.json", "compilerOptions": { "strict": false, "strictNullChecks": true } }',
  );
  fs.writeFileSync(path.join(root, 'tsconfig.loose.json'), '{ "compilerOptions": { "strict": false } }');
  const [partial, loose] = checkTsconfigStrictness(root, ['tsconfig.json', 'tsconfig.loose.json']);
  assert.equal(partial?.file, 'tsconfig.json');
  assert.match(partial.message, /^This tsconfig turns off strict mode while keeping `strictNullChecks`/);
  assert.equal(loose?.file, 'tsconfig.loose.json');
  assert.match(loose.message, /^This tsconfig turns off strict type checking, so null and undefined/);
});
