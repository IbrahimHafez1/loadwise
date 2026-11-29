import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import type { Node, SourceFile } from 'typescript';
import { normalizedBaselineLines } from '../../../lib/shared/reporting/baseline-lines.js';
import type { Finding } from '../../../lib/shared/types.js';
import os from 'node:os';
import type { TestContext } from 'node:test';

function tempProject(context: TestContext, files: Readonly<Record<string, string>>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loadwise-baseline-lines-'));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(root, name), text);
  return root;
}

const finding = (file: string, line: number): Finding => ({ ruleId: 'rule', message: 'rule', file, line });
const normalizedStatement = (...tokens: string[]): string => '\0baseline-tokens-v1\0' + JSON.stringify([true, tokens]);

test('normalizes many requested rows with one top-level syntax list traversal', (context) => {
  const statementCount = 128;
  const statements = Array.from({ length: statementCount }, (_, index) => `record( ${index} );`);
  const root = tempProject(context, { 'many.ts': statements.join('\n') });
  const file = path.join(root, 'many.ts');
  const source = ts.createSourceFile(file, statements[0], ts.ScriptTarget.Latest);
  const nodePrototype: Node = Object.getPrototypeOf(source.statements[0]);
  const getChildren = nodePrototype.getChildren;
  let statementVisits = 0;
  context.mock.method(nodePrototype, 'getChildren', function (this: Node, sourceFile?: SourceFile) {
    const children = getChildren.call(this, sourceFile);
    if (this.kind !== ts.SyntaxKind.SyntaxList || !ts.isSourceFile(this.parent)) return children;
    return new Proxy(children, {
      get(target, property, receiver) {
        if (typeof property === 'string' && /^\d+$/.test(property)) statementVisits++;
        return Reflect.get(target, property, receiver);
      },
    });
  });

  const indexes = [...statements.keys()].reverse();
  const lookup = normalizedBaselineLines(indexes.map((index) => finding(file, index + 1)));
  assert.deepEqual(
    indexes.map((index) => lookup(file, index + 1)),
    indexes.map((index) => normalizedStatement('record', '(', String(index), ')')),
  );
  assert.ok(statementVisits <= statementCount, `expected at most ${statementCount} visits, saw ${statementVisits}`);
});

test('preserves exact tokens and fallback for comments, multiline tokens and JSX', (context) => {
  const rows = [
    'const text = `start',
    '  middle',
    'end`;',
    'consume( /* keep */ value );',
    'const view = <div> spaced  text </div>;',
    'const split = <div>',
    '  spanning text',
    '</div>;',
    '/** note */',
    'export const next = 1;',
    'consume(last)   // trailing comment',
  ];
  const root = tempProject(context, { 'rows.tsx': rows.join('\r\n') });
  const file = path.join(root, 'rows.tsx');
  const jsx = normalizedStatement('const', 'view', '=', '<', 'div', '>', ' spaced  text ', '<', '/', 'div', '>');
  const expected: [number, string | undefined][] = [
    [10, normalizedStatement('export', 'const', 'next', '=', '1')],
    [3, undefined],
    [8, normalizedStatement('<', '/', 'div', '>')],
    [4, undefined],
    [2, undefined],
    [11, undefined],
    [5, jsx],
    [6, undefined],
    [1, undefined],
    [9, undefined],
    [7, undefined],
    [5, jsx],
    [0, undefined],
    [-1, undefined],
    [0.5, undefined],
    [12, undefined],
  ];
  const lookup = normalizedBaselineLines(expected.map(([line]) => finding(file, line)));
  assert.deepEqual(
    expected.map(([line]) => lookup(file, line)),
    expected.map(([, fingerprint]) => fingerprint),
  );
});
