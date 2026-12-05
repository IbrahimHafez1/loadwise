// Regression tests for gaps found by the per-rule detection set in bench/detection.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lint } from './helpers.js';
import type { Finding } from '../../lib/shared/types.js';

function linesOf(findings: Finding[], ruleId: string): (number | undefined)[] {
  return findings.filter((finding) => finding.ruleId === ruleId).map((finding) => finding.line);
}

test('untyped pg rows iterated with map or forEach report the per-row query as contextual', () => {
  const source = [
    "import { Pool } from 'pg';",
    'const pool = new Pool();',
    'export async function emails(ids: string[]) {',
    "  const users = await pool.query('SELECT id FROM users LIMIT 50');",
    "  await Promise.all(users.rows.map((user) => pool.query('SELECT email FROM emails WHERE user_id = $1', [user.id])));",
    "  users.rows.forEach((user) => pool.query('SELECT 1 FROM audit WHERE user_id = $1', [user.id]));",
    "  await Promise.all(ids.map((id) => pool.query('SELECT email FROM emails WHERE user_id = $1', [id])));",
    // The callback runs once, not per row, so it is no iteration.
    "  users.rows.then(() => pool.query('SELECT 2'));",
    '}',
  ].join('\n');
  const findings = lint(source).filter((finding) => finding.ruleId === 'pg-query-in-loop');
  assert.deepEqual(
    findings.map((finding) => [finding.line, /untyped/.test(finding.contextualReason ?? '')]),
    [
      [5, true],
      [6, true],
      // A typed array keeps the ordinary finding.
      [7, false],
    ],
  );
});

test('destructured pg rows returned from a handler count as an unbounded list response', () => {
  const source = [
    "import express from 'express';",
    "import { Pool } from 'pg';",
    'const pool = new Pool();',
    'const app = express();',
    "app.get('/products', async (_req, res) => {",
    "  const { rows } = await pool.query('SELECT id, name FROM products WHERE active = true');",
    '  res.json(rows);',
    '});',
    "app.get('/renamed', async (_req, res) => {",
    "  const { rows: products } = await pool.query('SELECT id, name FROM products WHERE active = true');",
    '  res.json(products);',
    '});',
    "app.get('/first', async (_req, res) => {",
    "  const [first] = (await pool.query('SELECT id, name FROM products WHERE active = true')).rows;",
    '  res.json(first);',
    '});',
    "app.get('/size', async (_req, res) => {",
    "  const { length } = (await pool.query('SELECT id, name FROM products WHERE active = true')).rows;",
    '  res.json(length);',
    '});',
    "app.get('/unused', async (_req, res) => {",
    "  const { rows } = await pool.query('SELECT id, name FROM products WHERE active = true');",
    '  res.json(rows.length);',
    '});',
    "app.get('/count', async (_req, res) => {",
    "  const { rowCount } = await pool.query('SELECT id FROM products');",
    '  res.json(rowCount);',
    '});',
    "app.get('/columns', async (_req, res) => {",
    "  const { fields } = await pool.query('SELECT id FROM products');",
    '  res.json(fields);',
    '});',
  ].join('\n');
  assert.deepEqual(linesOf(lint(source), 'unbounded-list-query'), [6, 10]);
});

test('an aliased list reaches the response only through the binding the alias declares', () => {
  const source = [
    "import express from 'express';",
    "import { Pool } from 'pg';",
    'const pool = new Pool();',
    'const app = express();',
    "app.get('/nested', async (req, res) => {",
    "  const { rows } = await pool.query('SELECT id, name FROM products WHERE active = true');",
    '  if (req.query.all) {',
    '    res.json(rows);',
    '    return;',
    '  }',
    '  res.json([]);',
    '});',
    "app.get('/hoisted', async (req, res) => {",
    "  if (req.query.all) { var { rows } = await pool.query('SELECT id, name FROM products WHERE active = true'); }",
    '  res.json(rows);',
    '});',
    // Each of these sends a different binding, or only a key, of the same name.
    "app.get('/block', async (_req, res) => {",
    "  const { rows } = await pool.query('SELECT id, name FROM products WHERE active = true');",
    '  const count = rows.length;',
    '  {',
    '    const rows = [count];',
    '    res.json(rows);',
    '  }',
    '});',
    "app.get('/callback', async (_req, res) => {",
    "  const { rows } = await pool.query('SELECT id, name FROM products WHERE active = true');",
    '  [rows.length].forEach((rows) => res.json(rows));',
    '});',
    "app.get('/key', async (_req, res) => {",
    "  const { rows } = await pool.query('SELECT id, name FROM products WHERE active = true');",
    '  res.json({ rows: rows.length });',
    '});',
    "app.get('/branch', async (req, res) => {",
    '  const rows: string[] = [];',
    '  if (req.query.all) {',
    "    const { rows } = await pool.query('SELECT id, name FROM products WHERE active = true');",
    '    console.log(rows.length);',
    '  }',
    '  res.json(rows);',
    '});',
  ].join('\n');
  assert.deepEqual(linesOf(lint(source), 'unbounded-list-query'), [6, 14]);
});

test('indexOf used as a membership test in a loop is reported like includes', () => {
  const source = [
    'export function pending(rows: { id: string }[], processedIds: string[]) {',
    '  const kept: { id: string }[] = [];',
    '  for (const row of rows) {',
    '    if (processedIds.indexOf(row.id) !== -1) continue;',
    '    if (processedIds.indexOf(row.id) >= 0) continue;',
    '    if (processedIds.indexOf(row.id) < 0) kept.push(row);',
    '  }',
    '  return kept;',
    '}',
    'export function positions(rows: { id: string }[], order: string[], names: string) {',
    // Positions and string searches have no Set equivalent.
    '  return rows.map((row) => [order.indexOf(row.id), names.indexOf(row.id) !== -1, order.indexOf(row.id, 1) !== -1]);',
    '}',
    'export function numeric(rows: number[], ids: number[]) {',
    '  return rows.filter((row) => ids.indexOf(row) !== -1);',
    '}',
  ].join('\n');
  const findings = lint(source).filter((finding) => finding.ruleId === 'array-repeated-membership');
  assert.deepEqual(
    findings.map((finding) => finding.line),
    [4, 5, 6, 14],
  );
  assert.match(findings[0].message, /Each indexOf\(\) can rescan this array/);
  // A string is never NaN, so only the numeric search mentions it.
  assert.doesNotMatch(findings[0].message, /NaN/);
  // `!== -1` asks for presence, `< 0` for absence, so only the second negates the lookup.
  assert.match(findings[0].message, /call `lookup\.has\(value\)`/);
  assert.match(findings[2].message, /call `!lookup\.has\(value\)`/);
  assert.match(findings[3].message, /Unlike indexOf\(\), a Set also finds NaN\.$/);
});

test('JSON.stringify passed to an injected write sink is per-item output', () => {
  const source = [
    'export function writeRows(rows: { payload: object }[], write: (line: string) => void, filters: object) {',
    '  for (const row of rows) {',
    "    write(JSON.stringify(row.payload) + '\\n');",
    '    const key = JSON.stringify(filters);',
    '    if (key.length > rows.length) return key;',
    '  }',
    '}',
  ].join('\n');
  assert.deepEqual(linesOf(lint(source), 'json-stringify-in-loop'), [4]);
});

test('JSON.stringify passed to a local write or push helper is per-item output only when the helper writes it', () => {
  const source = [
    "import { appendFileSync, createWriteStream } from 'node:fs';",
    "const out = createWriteStream('rows.ndjson');",
    'const seen = new Set<string>();',
    // The overload signatures come before the implementation that writes.
    'function write(line: string): void;',
    'function write(line: string, flush: boolean): void;',
    'function write(line: string) {',
    '  out.write(line);',
    '}',
    'const push = (value: string) => seen.add(value);',
    'export function writeRows(rows: { payload: object }[]) {',
    '  for (const row of rows) {',
    "    write(JSON.stringify(row.payload) + '\\n');",
    '    push(JSON.stringify(row.payload));',
    '  }',
    '}',
    'export function appendRows(rows: { payload: object }[]) {',
    // A `this` parameter and a type assertion do not hide the forwarded line.
    '  function push(this: void, line: string) {',
    "    appendFileSync('rows.ndjson', line as string);",
    '  }',
    '  for (const row of rows) push(JSON.stringify(row.payload));',
    '}',
  ].join('\n');
  assert.deepEqual(linesOf(lint(source), 'json-stringify-in-loop'), [13]);
});

test('JSON.stringify passed to an ambient write declaration is per-item output', () => {
  const source = [
    'declare function write(line: string): void;',
    'export function writeRows(rows: { payload: object }[]) {',
    '  for (const row of rows) write(JSON.stringify(row.payload));',
    '}',
  ].join('\n');
  assert.deepEqual(linesOf(lint(source), 'json-stringify-in-loop'), []);
});
