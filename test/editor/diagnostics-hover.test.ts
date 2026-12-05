import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { buildDiagnostics, hoverFor, inlayHints } from '../../lib/editor/diagnostics.js';
import { createEditorDocument } from '../../lib/editor/editor-document.js';
import { fixEdit } from '../../lib/editor/fix-edits.js';
import { tempDirectory } from '../shared/temp-project.js';

test('a wrapped hover shows every replacement line and preserves the exact edit', (context) => {
  const root = tempDirectory(context, 'loadwise-hover-');
  const file = 'orders.ts';
  const filename = path.join(root, file);
  const uri = pathToFileURL(filename).href;
  const before = 'load(' + 'x'.repeat(420) + ');';
  const after = Array.from({ length: 20 }, (_, row) => 'loadOnce(' + 'y'.repeat(420) + row + ');').join('\n');
  fs.writeFileSync(filename, before);
  const document = createEditorDocument(filename, before, { version: 1 });
  const [entry] = buildDiagnostics(
    root,
    'loadwise perf',
    [
      {
        file,
        line: 1,
        column: 1,
        ruleId: 'array-repeated-membership',
        message: 'Repeated work. A follow-up sentence belongs in hover, including [literal formatting].',
        fix: {
          changes: [{ file, line: 1, before, after }],
          note: 'Keep the original result and review the following call sites.',
          requiresReview: true,
        },
      },
    ],
    { documentFor: () => document },
  );
  assert.equal(entry.diagnostic.message, 'Repeated work.');
  const markdown = hoverFor(document, [entry], { line: 0, character: 1 }, root)?.markdown;
  assert.ok(markdown);
  assert.match(markdown, /\*\*Why this was flagged\*\*/);
  assert.match(markdown, /sentence belongs in hover/);
  assert.ok(markdown.includes('\\[literal formatting\\]'));
  assert.match(markdown, /\*\*What to change\*\*/);
  assert.match(markdown, /\*\*Suggested replacement\*\*/);
  assert.match(markdown, /Code wraps for display/);
  assert.match(markdown, /Keep the original result/);
  assert.match(markdown, /Review this change and apply it individually/);
  assert.match(markdown, /Use the Apply fix code action/);
  const blocks = [...markdown.matchAll(/```typescript\n([\s\S]*?)\n```/g)].map((match) => match[1].split('\n'));
  assert.equal(blocks.length, 2);
  for (const block of blocks) {
    assert.ok(
      block.every((line) => line.length <= 80),
      'even unbroken code is kept within the preview width',
    );
  }
  assert.equal(blocks[0].join(''), before);
  assert.equal(blocks[1].join(''), after.replaceAll('\n', ''));
  assert.ok(blocks[1].length > 20);
  assert.ok(entry.anchor.fix);
  const result = fixEdit(entry.anchor.fix, {
    documentFor: () => document,
    uriFor: () => uri,
    keyOf: (target) => target,
    supportsDocumentChanges: false,
    canCreateFiles: false,
    failureHandling: undefined,
  });
  assert.ok(result.edit, result.error);
  assert.equal(result.edit.changes?.[uri][0].newText, after);
});

test('a report suggestion stays visible when a refreshed hover has no usable comparison', (context) => {
  const root = tempDirectory(context, 'loadwise-hover-');
  const file = 'orders.ts';
  const filename = path.join(root, file);
  const code = 'lookup();';
  fs.writeFileSync(filename, code);
  const saved = createEditorDocument(filename, code, { version: 1 });
  const entries = buildDiagnostics(
    root,
    'loadwise perf',
    [
      {
        file,
        line: 1,
        column: 1,
        ruleId: 'manual-review-only',
        message: 'This lookup depends on the caller. Inspect its contract first.',
        suggestion: 'Batch the lookup only after confirming that caller order is stable.',
      },
    ],
    { documentFor: () => saved },
  );
  const dirty = createEditorDocument(filename, code + '\n// Work in progress', { version: 2, isDirty: true });
  const markdown = hoverFor(dirty, entries, { line: 0, character: 1 }, root)?.markdown;
  assert.ok(markdown);
  assert.match(markdown, /\*\*What to change\*\*/);
  assert.match(markdown, /Batch the lookup only after confirming that caller order is stable/);
  assert.doesNotMatch(markdown, /(?:Suggested|Illustrative) replacement|Apply fix/);
});

test('a long index recommendation is sent in full at the end of the flagged line', (context) => {
  const root = tempDirectory(context, 'loadwise-index-hover-');
  const file = 'orders.ts';
  const filename = path.join(root, file);
  const before = '  status: string;';
  const editedLine = "@Entity('orders')";
  const after = "  @Index('school_admin_invitations_status_email_expiration_idx', ['status', 'email', 'expiresAt'])";
  const text = before + '\n' + editedLine;
  fs.writeFileSync(filename, text);
  const document = createEditorDocument(filename, text, { version: 1 });
  const entries = buildDiagnostics(
    root,
    'loadwise perf',
    [
      {
        file,
        line: 1,
        column: 3,
        ruleId: 'index-missing-filter',
        message: 'Add an index for this filter.',
        suggestion: after.trim(),
        fix: { changes: [{ file, line: 2, before: editedLine, after: after.trim() + '\n' + editedLine }] },
      },
    ],
    { documentFor: () => document },
  );
  const [hint] = inlayHints(
    document,
    entries,
    {
      start: { line: 0, character: 0 },
      end: { line: 0, character: before.length },
    },
    root,
  );
  assert.equal(hint.label, 'Quick Fix · ' + after.trim());
  assert.equal(hint.textEdits, undefined);
  assert.deepEqual(hint.position, { line: 0, character: before.length });
  assert.ok(hint.tooltip && typeof hint.tooltip === 'object');
  const block = hint.tooltip.value.split('**Suggested replacement**')[1].match(/```typescript\n([\s\S]*?)\n```/);
  assert.equal(block?.[1].replaceAll('\n', ''), after.trim() + editedLine);
});
