import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { buildDiagnostics } from '../../lib/editor/diagnostics.js';
import { createEditorDocument } from '../../lib/editor/editor-document.js';

test('C# client aliases agree on diagnostic columns after a supplementary Unicode character', () => {
  const root = path.resolve('project');
  const text = '/*\u{1f600}*/ risky();';
  const utf16 = text.indexOf('risky');
  const codePoints = Array.from(text.slice(0, utf16)).length;
  for (const [languageId, file, column] of [
    ['cs', 'example.cs', codePoints],
    ['csharp', 'example.cs', codePoints],
    ['typescript', 'example.ts', utf16],
  ] as const) {
    const document = createEditorDocument(path.join(root, file), text, { languageId });
    const [entry] = buildDiagnostics(
      root,
      'loadwise perf',
      [{ file, line: 1, column: column + 1, ruleId: 'test', message: 'Example' }],
      {
        documentFor: () => document,
      },
    );
    assert.equal(entry.diagnostic.range.start.character, utf16, languageId);
  }
});
