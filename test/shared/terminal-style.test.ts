import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  stylePatchLine,
  styleSectionHeader,
  styleTerminalLine,
  styleTerminalText,
} from '../../lib/shared/system/terminal-style.js';
import { terminalSafe } from '../../lib/shared/system/terminal-safe.js';
import { formatCheckText } from '../../lib/shared/reporting/check-text.js';

const envKeys = [
  'NO_COLOR',
  'FORCE_COLOR',
  'TERM',
  'LOADWISE_AGENT',
  'AI_AGENT',
  'CODEX_TOOL_CALL_ID',
  'CODEX_THREAD_ID',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDECODE',
  'CURSOR_AGENT',
  'WINDSURF_AGENT',
  'CLINE_ACTIVE',
  'ROO_CODE',
  'AIDER',
  'GEMINI_CLI',
  'COPILOT_AGENT',
] as const;

test('default styling respects NO_COLOR, TERM=dumb, FORCE_COLOR, and AI agent sessions', () => {
  const saved = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  const origIsTTY = process.stdout.isTTY;
  try {
    for (const key of envKeys) delete process.env[key];

    Object.defineProperty(process.stdout, 'isTTY', { value: false, configurable: true });
    assert.equal(styleSectionHeader('Performance'), '== Performance ==');

    Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true });
    assert.ok(styleSectionHeader('Performance').includes('\x1b[1;36m'));

    process.env.NO_COLOR = '1';
    assert.equal(styleSectionHeader('Performance'), '== Performance ==');
    delete process.env.NO_COLOR;

    process.env.TERM = 'dumb';
    assert.equal(styleSectionHeader('Performance'), '== Performance ==');
    delete process.env.TERM;

    process.env.FORCE_COLOR = '0';
    assert.equal(styleSectionHeader('Performance'), '== Performance ==');
    process.env.FORCE_COLOR = 'false';
    assert.equal(styleSectionHeader('Performance'), '== Performance ==');
    delete process.env.FORCE_COLOR;

    for (const key of ['AI_AGENT', 'CLAUDECODE', 'CURSOR_AGENT'] as const) {
      process.env[key] = '1';
      assert.equal(styleSectionHeader('Performance'), '== Performance ==');
      process.env.LOADWISE_AGENT = '0';
      assert.ok(styleSectionHeader('Performance').includes('\x1b[1;36m'));
      delete process.env.LOADWISE_AGENT;
      process.env.FORCE_COLOR = '1';
      assert.ok(styleSectionHeader('Performance').includes('\x1b[1;36m'));
      delete process.env.FORCE_COLOR;
      delete process.env[key];
    }
  } finally {
    Object.defineProperty(process.stdout, 'isTTY', { value: origIsTTY, configurable: true });
    for (const key of envKeys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});

test('disabled styling preserves plain text byte-for-byte', () => {
  assert.equal(styleSectionHeader('Performance', false), '== Performance ==');
  const sample = 'src/a.ts:1:2 [array-repeated-find #abc] high: Repeated lookup.\n1 file(s) checked, 1 finding(s).\n';
  assert.equal(styleTerminalText(sample, false), sample);
});

test('combined explanations wrap with a hanging indent and leave exact edits and commands alone', () => {
  const finding = 'src/a.ts:1:2 [array-repeated-find #abc] high: Use a lookup table to reuse entries in the loop.';
  const details =
    "    + const exactValue = 'two  spaces and a long line';\n  fix: npx loadwise perf --fix --only abc\n";
  const display = formatCheckText(finding + '\n' + details, 28);
  assert.equal(
    display,
    'src/a.ts:1:2 [array-repeated-find #abc] high\n  Why: Use a lookup table to\n       reuse entries in the\n       loop.\n' +
      details,
  );
});

test('enabled styling formats headers, severities, diffs, and clean summaries', () => {
  assert.equal(stylePatchLine('-removed', false), '-removed');
  assert.ok(stylePatchLine('-removed', true).startsWith('\x1b[31m'));
  assert.ok(stylePatchLine('+added', true).startsWith('\x1b[32m'));
  assert.ok(stylePatchLine('@@ -1,1 +1,1 @@', true).startsWith('\x1b[36m'));
  const header = styleSectionHeader('Reliability', true);
  assert.ok(header.includes('\x1b[1;36m━━ Reliability '));

  const finding = styleTerminalLine('src/tx.ts:4:14 [pg-transaction-on-pool #245ca194d514] critical: Pool tx', true);
  assert.ok(finding.includes('\x1b[36msrc/tx.ts:4:14\x1b[0m'));
  assert.ok(finding.includes('\x1b[1;31mcritical\x1b[0m'));
  const checkFinding = styleTerminalLine('src/order service.ts:9 [array-repeated-find #abc123] medium', true);
  assert.ok(checkFinding.includes('\x1b[36msrc/order service.ts:9\x1b[0m'));
  assert.ok(checkFinding.endsWith('\x1b[1;33mmedium\x1b[0m'));

  assert.ok(styleTerminalLine('    - await pool.query("BEGIN");', true).startsWith('\x1b[31m'));
  assert.ok(styleTerminalLine('    + await client.query("BEGIN");', true).startsWith('\x1b[32m'));
  assert.ok(
    styleTerminalLine('1 file(s) checked, 0 finding(s).', true).includes(
      '\x1b[1;32m✓ 1 file(s) checked, 0 finding(s).\x1b[0m',
    ),
  );
  assert.ok(
    styleTerminalLine('1 file(s) checked, 2 finding(s).', true).includes(
      '\x1b[1;33m1 file(s) checked, 2 finding(s).\x1b[0m',
    ),
  );
  assert.equal(
    styleTerminalLine('1 file checked, 0 findings.', true),
    '\x1b[1;32m✓ 1 file checked, 0 findings.\x1b[0m',
  );
  assert.ok(
    styleTerminalLine('[unused-import] low: Unused import (2 findings)', true).includes('\x1b[2;36mlow\x1b[0m'),
  );
  assert.ok(styleTerminalLine('  src/a.ts:1:2 #abc123', true).includes('\x1b[35m #abc123\x1b[0m'));
  assert.ok(styleTerminalLine('  Fix (src/a.ts:1):', true).includes('\x1b[2;36mFix (src/a.ts:1):\x1b[0m'));
  assert.ok(styleTerminalLine('  Hot path: POST /pay (route)', true).includes('\x1b[2;36mHot path:\x1b[0m'));
  assert.ok(styleTerminalLine('  Note: check callers', true).includes('\x1b[2;36mNote:\x1b[0m'));
  assert.ok(
    styleTerminalLine('Fix all: npx loadwise perf --fix --only a,b', true).includes(
      '\x1b[1;36mnpx loadwise perf --fix --only a,b\x1b[0m',
    ),
  );
  assert.equal(styleTerminalLine('', true), '');
  assert.equal(styleTerminalText('', true), '');
  assert.equal(styleTerminalText('line1\n', true), 'line1\n');
});

test('terminalSafe neutralizes untrusted escape sequences before styling', () => {
  const dirty = 'src/a.ts:1:1 [rule #1] high: bad \x1b[31mred\x1b[0m';
  const safe = terminalSafe(dirty);
  assert.ok(!safe.includes('\x1b'));
  assert.ok(safe.includes('\uFFFD'));
  const styled = styleTerminalLine(safe, true);
  assert.ok(styled.includes('\uFFFD'));
});
