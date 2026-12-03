// Duplicate-implementation fixes keep `async` on the shared function made from identical private
// methods, so an `await` in the copied body still compiles.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { applyFix } from '../../lib/editor/apply-fix.js';
import { buildFix, createFileCache } from '../../lib/maintainability/cli/site-fix.js';
import { tempDirectory } from '../shared/temp-project.js';
import type { TestContext } from 'node:test';
import type { FindingFix } from '../../lib/shared/types.js';
import type { FileMap } from '../types/project-files.js';

function service(name: string, modifier: string) {
  return [
    "import type { Source } from '../source';",
    `export class ${name} {`,
    `  private ${modifier}loadValue(source: Source, key: string): ${modifier ? 'Promise<number>' : 'number'} {`,
    `    const found = ${modifier ? 'await ' : ''}source.get(key);`,
    '    if (found === undefined) return 0;',
    '    return found + 1;',
    '  }',
    '',
    `  ${modifier ? 'async ' : ''}read(source: Source) {`,
    `    return ${modifier ? 'await ' : ''}this.loadValue(source, 'a');`,
    '  }',
    '}',
    '',
  ].join('\n');
}

const support = { 'src/source.ts': 'export interface Source { get(key: string): number | undefined }\n' };

function filesWith(modifier: string): FileMap {
  return {
    'src/orders/orders.service.ts': service('OrdersService', modifier),
    'src/users/users.service.ts': service('UsersService', modifier),
  };
}

function fixFor(context: TestContext, files: FileMap) {
  const root = tempDirectory(context, 'loadwise-async-methods-');
  for (const [name, text] of Object.entries({ ...support, ...files })) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  const marker = 'loadValue(source';
  const sites = Object.entries(files).map(([file, text]) => {
    const lines = text.split('\n');
    const line = lines.findIndex((row) => row.includes(marker));
    return { file, line: line + 1, column: lines[line].indexOf(marker) + 1 };
  });
  const fix = buildFix(
    { ...sites[0], related: sites.slice(1), ruleId: 'duplicate-implementation', message: 'duplicate implementation' },
    createFileCache(root),
  );
  assert.ok(fix, 'expected a fix');
  return { root, fix };
}

function applyAndCheck(root: string, fix: FindingFix, files: FileMap) {
  const result = applyFix(fix, {
    readFile: (file) => fs.readFileSync(path.join(root, file), 'utf8'),
    writeFile: (file, text: string) => fs.writeFileSync(path.join(root, file), text),
  });
  assert.equal(result.error, undefined);
  const program = ts.createProgram(
    [...Object.keys(support), ...Object.keys(files), 'src/load-value.ts'].map((file) => path.join(root, file)),
    { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, types: [] },
  );
  return {
    helper: fs.readFileSync(path.join(root, 'src/load-value.ts'), 'utf8'),
    errors: ts.getPreEmitDiagnostics(program).map((item) => ts.flattenDiagnosticMessageText(item.messageText, ' ')),
  };
}

test('the shared function made from identical async methods stays async', (context) => {
  const files = filesWith('async ');
  const { root, fix } = fixFor(context, files);
  const { helper, errors } = applyAndCheck(root, fix, files);
  assert.match(helper, /export async function loadValue\(/);
  assert.deepEqual(errors, []);
});

test('the shared function made from identical synchronous methods stays synchronous', (context) => {
  const files = filesWith('');
  const { root, fix } = fixFor(context, files);
  const { helper, errors } = applyAndCheck(root, fix, files);
  assert.match(helper, /export function loadValue\(/);
  assert.deepEqual(errors, []);
});
