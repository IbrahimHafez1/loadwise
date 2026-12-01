import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeFile } from '../../lib/accessibility/analyze.js';
import { withProgram } from '../performance/helpers.js';

function positions(source: string) {
  return withProgram(source, {}, (program, sourceFile) => analyzeFile(program, sourceFile)).map(
    ({ ruleId, line, column }) => [ruleId, line, column],
  );
}

test('cooked inline markup retains positions in each spelling of the TypeScript literal', () => {
  const markup =
    '<div role="button"></div><input type="hidden"><meta name="viewport" content="user-scalable=no"><span aria-labl="Hi"></span>';
  for (const literal of [JSON.stringify(markup), "'" + markup + "'", '`' + markup + '`']) {
    const source = "import { Component } from '@angular/core';\n@Component({template: " + literal + '}) class Page {}';
    const line = source.split('\n')[1];
    assert.deepEqual(positions(source), [
      ['a11y-viewport-zoom-disabled', 2, line.indexOf('<meta') + 1],
      ['a11y-invalid-aria', 2, line.indexOf('aria-labl') + 1],
    ]);
  }
});

test('inline template coordinates survive escaped newlines, Unicode code points and line continuations', () => {
  const source = [
    "import { Component } from '@angular/core';",
    '@Component({template: "' + String.raw`\u{1F30D}\n\x3cimg>` + '\\',
    String.raw`<span aria-labl=\"Hi\"></span>` + '"}) class Page {}',
  ].join('\r\n');
  const lines = source.split('\r\n');
  assert.deepEqual(positions(source), [
    ['a11y-img-missing-alt', 2, lines[1].indexOf('\\x3c') + 1],
    ['a11y-invalid-aria', 3, lines[2].indexOf('aria-labl') + 1],
  ]);
});
