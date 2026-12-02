import assert from 'node:assert/strict';
import test from 'node:test';
import { createAnalyzer } from '../../lib/security/analyze.js';
import { checkEscapeReplace } from '../../lib/security/injection/escape-replace.js';
import { withProgram } from '../performance/helpers.js';
import type { Finding } from '../../lib/shared/types.js';

const analyze = createAnalyzer([{ checks: { CallExpression: [checkEscapeReplace] } }]);

function scan(source: string): Finding[] {
  return withProgram(source, {}, (program, sourceFile) => analyze(program, sourceFile));
}

function assertReported(sources: readonly string[], fragment: string) {
  for (const source of sources) {
    const findings = scan(source);
    assert.equal(findings.length, 1, source);
    assert.equal(findings[0].ruleId, 'escape-replace-incomplete', source);
    assert.match(findings[0].message, new RegExp(fragment), source);
  }
}

function assertQuiet(sources: readonly string[]) {
  for (const source of sources) assert.deepEqual(scan(source), [], source);
}

test('escape-replace-incomplete reports a replace that escapes only the first match', () => {
  assertReported(
    [
      String.raw`export const quote = (name: string) => name.replace('"', '\\"');`,
      String.raw`export const html = (html: string) => html.replace('<', '&lt;');`,
      String.raw`export const amp = (text: string) => text.replace('&', '&amp;');`,
      String.raw`export const apostrophe = (text: string) => text.replace("'", '&#39;');`,
      String.raw`export const percent = (text: string) => text.replace('%', '%25');`,
      String.raw`export const newline = (text: string) => text.replace('\n', '\\n');`,
      String.raw`export const backslash = (text: string) => text.replace('\\', '\\\\');`,
      String.raw`export const regex = (html: string) => html.replace(/</, '&lt;');`,
      String.raw`export const matched = (name: string) => name.replace('"', '\\$&');`,
    ],
    'escapes only the first match',
  );
});

test('escape-replace-incomplete reports a backslash escape that leaves backslashes unescaped', () => {
  assertReported(
    [
      String.raw`export const cell = (cell: string) => cell.replaceAll('|', '\\|');`,
      String.raw`export const escapeCell = (text: string): string => text.replaceAll('|', '\\|');`,
      String.raw`export const quote = (s: string) => s.replace(/"/g, '\\"');`,
      String.raw`export const quotes = (s: string) => s.replace(/["']/g, '\\$&');`,
      String.raw`export const like = (s: string) => s.trim().replaceAll('%', '\\%');`,
      // Escaping backslashes afterwards doubles the backslash the quote escape added.
      String.raw`export const late = (s: string) => s.replace(/"/g, '\\"').replace(/\\/g, '\\\\');`,
      String.raw`export const json = (value: object) => JSON.stringify(value).replaceAll('"', '\\"');`,
    ],
    'leaves backslashes unescaped',
  );
});

test('escape-replace-incomplete stays quiet for complete escapes, other replacements and other receivers', () => {
  assertQuiet([
    String.raw`export const chain = (s: string) => s.replaceAll('\\', '\\\\').replaceAll('"', '\\"');`,
    String.raw`export const regex = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');`,
    String.raw`export const fixed = (text: string): string => text.replaceAll('\\', '\\\\').replaceAll('|', '\\|');`,
    String.raw`export function variable(s: string) { const e = s.replaceAll('\\', '\\\\'); return e.replaceAll('"', '\\"'); }`,
    String.raw`export function reassigned(s: string) { let out = s; out = out.replace(/\\/g, '\\\\'); return out.replace(/"/g, '\\"'); }`,
    String.raw`export function sameVariable(s: string) { s = s.replace(/\\/g, '/'); return s.replace(/"/g, '\\"'); }`,
    String.raw`export const both = (s: string) => s.replace(/[\\|]/g, '\\$&');`,
    "export const regexEscape = (s: string) => s.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&');",
    String.raw`export const extension = (path: string) => path.replace('.ts', '.js');`,
    String.raw`export const removal = (s: string) => s.replace('<', '');`,
    String.raw`export const globalEntity = (s: string) => s.replace(/</g, '&lt;');`,
    String.raw`export const all = (s: string) => s.replaceAll('<', '&lt;');`,
    String.raw`export const display = (s: string) => s.replace(/\n/g, '\\n');`,
    String.raw`export const json = (s: string) => JSON.stringify(s);`,
    String.raw`export const callback = (s: string) => s.replace('<', () => '&lt;');`,
    String.raw`export const dynamic = (s: string, to: string) => s.replace('<', to);`,
    String.raw`export const sticky = (s: string) => s.replace(/</y, '&lt;');`,
    String.raw`declare function escapeBackslashes(s: string): string;
export const helper = (s: string) => escapeBackslashes(s).replaceAll('|', '\\|');`,
    String.raw`class Doc { replace(from: string, to: string) { return from + to; } }
export const own = new Doc().replace('<', '&lt;');`,
    String.raw`export function untyped(s: any) { return s.replace('<', '&lt;'); }`,
    String.raw`const BACKSLASHES = /\\/g; export const named = (s: string) => s.replace(BACKSLASHES, '\\\\').replace(/"/g, '\\"');`,
    String.raw`export const unknown = (s: string, re: RegExp) => s.replace(re, '').replaceAll('|', '\\|');`,
    String.raw`export const encoded = (s: string) => encodeURIComponent(s).replaceAll("'", "\\'");`,
    String.raw`let LT = '<'; export const mutable = (s: string) => s.replace(LT, '&lt;');`,
  ]);
});

test('escape-replace-incomplete stays quiet for comparison operands and final JSON encoding', () => {
  assertQuiet([
    String.raw`export const contains = (outer: string, inner: string) => outer.includes(inner.replace(/"/g, '\\"'));`,
    String.raw`export const equal = (outer: string, inner: string) => inner.replace(/"/g, '\\"') === outer;`,
    String.raw`export const encode = (value: string) => JSON.stringify(value.replaceAll("'", "\\'"));`,
    String.raw`function replaceValue(_key: string, value: unknown) {
      if (typeof value === 'string') return value.replaceAll("'", "\\'");
      return value;
    }
    export const encode = (value: unknown) => JSON.stringify(value, replaceValue);`,
  ]);
  assertReported(
    [
      String.raw`class Sink { includes(value: string) { return value; } }
        export const encode = (input: string) => new Sink().includes(input.replaceAll("'", "\\'"));`,
      String.raw`function replaceValue(_key: string, value: string) { return value.replaceAll("'", "\\'"); }
        export const encode = (value: string) => JSON.stringify(value, replaceValue);
        export const raw = (value: string) => replaceValue('', value);`,
      String.raw`export const encode = (value: string, JSON: { stringify(input: string): string }) => JSON.stringify(value.replaceAll("'", "\\'"));`,
      String.raw`export const encode = (value: string) => JSON.stringify(value.replaceAll("'", "\\'"), (_key, item) => item);`,
      String.raw`function replaceValue(_key: string, value: string) { return value.replaceAll("'", "\\'"); }
        export const encode = (value: string) => JSON.stringify(value, replaceValue);
        export { replaceValue as exportedReplacer };`,
    ],
    'leaves backslashes unescaped',
  );
  assertReported(
    [String.raw`export const contains = (outer: string, inner: string) => outer.includes(inner.replace('"', '\\"'));`],
    'first match',
  );
});

test('escape-replace-incomplete sees through receiver syntax variants', () => {
  assertReported(
    [
      String.raw`export const parenthesized = (cell: string) => (cell).replace('<', '&lt;');`,
      String.raw`export const converted = (value: unknown) => String(value).replace('<', '&lt;');`,
      String.raw`export const optional = (s?: string) => s?.replace('<', '&lt;');`,
      String.raw`export function aliased(cell: string) { const alias = cell; return alias.replace('<', '&lt;'); }`,
      String.raw`export const element = (s: string) => s['replace']('<', '&lt;');`,
      String.raw`const LT = '<'; const ENTITY = '&lt;'; export const named = (s: string) => s.replace(LT, ENTITY);`,
    ],
    'escapes only the first match',
  );
  assertReported(
    [
      String.raw`export const parenthesized = (cell: string) => (cell).replaceAll('|', '\\|');`,
      String.raw`export const converted = (value: unknown) => String(value).replaceAll('|', '\\|');`,
      String.raw`export const optional = (s?: string) => s?.replaceAll('|', '\\|');`,
      String.raw`export function aliased(cell: string) { const alias = cell; return alias.replaceAll('|', '\\|'); }`,
      String.raw`const QUOTES = /["']/g; export const named = (s: string) => s.replace(QUOTES, '\\$&');`,
    ],
    'leaves backslashes unescaped',
  );
  assertQuiet([
    String.raw`export const converted = (value: unknown) => String(value).replaceAll('\\', '\\\\').replaceAll('|', '\\|');`,
    String.raw`export function aliased(cell: string) { const alias = cell.replaceAll('\\', '\\\\'); return (alias)?.replaceAll('|', '\\|'); }`,
  ]);
});

test('escape-replace-incomplete reports each call of a chain at its method name', () => {
  const findings = scan(String.raw`export const html = (s: string) => s.replace('<', '&lt;').replace('>', '&gt;');`);
  assert.deepEqual(
    findings.map(({ column }) => column),
    [38, 59],
  );
});
test('escape-replace-incomplete only credits assignments that feed the same receiver', () => {
  assertReported(
    [
      String.raw`export function preview(cell: string) { const preview = cell.replaceAll('\\', '\\\\'); return [preview, cell.replaceAll('|', '\\|')]; }`,
      String.raw`export function discard(cell: string) { cell.replaceAll('\\', '\\\\'); return cell.replaceAll('|', '\\|'); }`,
      String.raw`export function shadow(cell: string) { { let cell = 'plain'; cell = cell.replaceAll('\\', '\\\\'); } return cell.replaceAll('|', '\\|'); }`,
      String.raw`export function overwrite(cell: string, plain: string) { cell = cell.replaceAll('\\', '\\\\'); cell = plain; return cell.replaceAll('|', '\\|'); }`,
      String.raw`export function branch(cell: string, show: boolean) { if (show) cell = cell.replaceAll('\\', '\\\\'); return cell.replaceAll('|', '\\|'); }`,
    ],
    'leaves backslashes unescaped',
  );
  assertQuiet([
    String.raw`export function assigned(cell: string) { cell = cell.replaceAll('\\', '\\\\'); return cell.replaceAll('|', '\\|'); }`,
    String.raw`export function another(cell: string, plain: string) { cell = plain.replaceAll('\\', '\\\\'); return cell.trim().replaceAll('|', '\\|'); }`,
  ]);
});

test('escape-replace-incomplete tracks the matching initializer in a declaration list', () => {
  assertQuiet([
    String.raw`export function formatCell(cell: string) { let escaped = cell.replaceAll('\\', '\\\\'), label = 'row'; return [label, escaped.replaceAll('|', '\\|')]; }`,
  ]);
  assertReported(
    [
      String.raw`export function formatCell(cell: string) { let escaped = cell.replaceAll('\\', '\\\\'), label = (escaped = cell); return [label, escaped.replaceAll('|', '\\|')]; }`,
    ],
    'leaves backslashes unescaped',
  );
});

test('escape-replace-incomplete preserves reads before a containing assignment writes', () => {
  assertQuiet([
    String.raw`export function formatCell(cell: string) { cell = cell.replaceAll('\\', '\\\\'); cell = cell.replaceAll('|', '\\|'); return cell; }`,
    String.raw`export function formatCell(cell: string) { cell = cell.replaceAll('\\', '\\\\'); cell = cell.trim(); return cell.replaceAll('|', '\\|'); }`,
    String.raw`export function formatCell(cell: string, plain: string) { cell = cell.replaceAll('\\', '\\\\'); cell = (cell.replaceAll('|', '\\|'), cell = plain); return cell; }`,
  ]);
  assertReported(
    [
      String.raw`export function formatCell(cell: string, plain: string) { cell = cell.replaceAll('\\', '\\\\'); cell = (cell = plain, cell.replaceAll('|', '\\|')); return cell; }`,
    ],
    'leaves backslashes unescaped',
  );
});

test('escape-replace-incomplete traces direct enclosing blocks without crossing uncertain writes', () => {
  assertQuiet([
    String.raw`export function formatCell(cell: string, show: boolean) { let escaped = cell.replaceAll('\\', '\\\\'); if (show) { { return escaped.replaceAll('|', '\\|'); } } }`,
    String.raw`export function formatCell(cell: string) { let escaped = cell; if ((escaped = cell.replaceAll('\\', '\\\\'))) { return escaped.replaceAll('|', '\\|'); } }`,
    String.raw`export function formatCell(cell: string) { let escaped = cell; if ((escaped = cell.replaceAll('\\', '\\\\'))) { return escaped; } else { return escaped.replaceAll('|', '\\|'); } }`,
  ]);
  assertReported(
    [
      String.raw`export function formatCell(cell: string, show: boolean) { let escaped = cell.replaceAll('\\', '\\\\'); if (show) { escaped = cell; return escaped.replaceAll('|', '\\|'); } }`,
      String.raw`export function formatCell(cell: string) { let escaped = cell.replaceAll('\\', '\\\\'); if ((escaped = cell)) { return escaped.replaceAll('|', '\\|'); } }`,
      String.raw`export function formatCell(cell: string, show: boolean) { let escaped = cell; if (show || (escaped = cell.replaceAll('\\', '\\\\'))) { return escaped.replaceAll('|', '\\|'); } }`,
    ],
    'leaves backslashes unescaped',
  );
});

test('escape-replace-incomplete defers when the receiver walk exhausts its depth limit', () => {
  const normalizers = '.trim()'.repeat(10);
  assertQuiet([
    String.raw`export function formatCell(cell: string) { return cell.replaceAll('\\', '\\\\')${normalizers}.replaceAll('|', '\\|'); }`,
  ]);
});

test('escape-replace-incomplete only carries escape evidence through value-preserving array maps', () => {
  const source = (callback: string) =>
    String.raw`export function format(input: string, raw: string) {
      const lines = input.replaceAll('\\', '\\\\').split('\n');
      const output = lines.map(${callback}).join('\n');
      return output.replaceAll('|', '\\|');
    }`;
  assertQuiet([source('(line) => line'), source('function (line) { return (line); }')]);
  assertReported(
    [
      source('() => raw'),
      source('(line) => line.slice(1)'),
      source('(line, index) => index === 0 ? raw : line'),
      source('(line) => { line = raw; return line; }'),
      source('(line, index, items, ignored = (line = raw)) => line'),
    ],
    'leaves backslashes unescaped',
  );
});
