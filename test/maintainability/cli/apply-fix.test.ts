import assert from 'node:assert/strict';
import test from 'node:test';
import { applyAllChangesToText } from '../../../lib/maintainability/cli/apply-fix.js';

// Pins the maintainability contract, which differs from lib/editor/apply-fix.ts on purpose: every
// line is rejoined with the file's dominant line break, and one already-applied change refuses the
// whole file instead of being skipped.

test('a change in a CRLF file keeps CRLF line endings', () => {
  const change = { file: 'source.ts', line: 2, before: 'two();', after: 'await two();' };
  assert.equal(applyAllChangesToText('one();\r\ntwo();\r\n', [change]).text, 'one();\r\nawait two();\r\n');
});

test('a mixed-EOL file is rejoined with CRLF everywhere', () => {
  const change = { file: 'source.ts', line: 1, before: 'one();', after: 'first();' };
  assert.equal(
    applyAllChangesToText('one();\ntwo();\r\nthree();\n', [change]).text,
    'first();\r\ntwo();\r\nthree();\r\n',
  );
});

test('two changes that replace overlapping lines are refused', () => {
  const first = { file: 'source.ts', line: 1, before: 'one();\ntwo();', after: 'both();' };
  const second = { file: 'source.ts', line: 2, before: 'two();', after: 'await two();' };
  assert.equal(applyAllChangesToText('one();\ntwo();\nthree();', [first, second]).error, 'overlapping changes');
});

test('an unterminated last line stays unterminated when it is replaced', () => {
  const change = { file: 'source.ts', line: 2, before: 'two();', after: 'await two();' };
  assert.equal(applyAllChangesToText('one();\ntwo();', [change]).text, 'one();\nawait two();');
});

test('lines inserted after the last line keep the trailing line break', () => {
  const change = { file: 'source.ts', line: 2, before: 'two();', after: 'two();\nthree();' };
  assert.equal(applyAllChangesToText('one();\ntwo();\n', [change]).text, 'one();\ntwo();\nthree();\n');
});

test('one already-applied change refuses the whole file', () => {
  const helper = {
    file: 'source.ts',
    line: 1,
    before: 'async function ids() {}',
    after: 'async function ids() {}\nasync function idsMany() {}',
  };
  const call = { file: 'source.ts', line: 3, before: 'for (const x of xs) await ids(x);', after: 'await idsMany(xs);' };
  const applied = ['async function ids() {}', 'async function idsMany() {}', 'for (const x of xs) await ids(x);'];
  assert.equal(applyAllChangesToText(applied.join('\n'), [helper, call]).error, 'already applied');
});
