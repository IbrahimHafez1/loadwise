// xpath-injection: request data in the expression text of the `xpath` package. Constant
// expressions, values passed as XPath variables and same-named methods of other objects are silent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lintBothWays, stubs } from './helpers.js';
import type { LocatedFinding } from '../types/security.js';

const ruleId = 'xpath-injection';

const packages = {
  ...stubs.express,
  'node_modules/xpath/index.d.ts': [
    'export declare function select(expression: string, node: unknown): unknown;',
    'export declare function select1(expression: string, node: unknown): unknown;',
    'export declare function evaluate(expression: string, node: unknown, resolver: unknown, type: number, result: unknown): unknown;',
    'export declare function parse(expression: string): { select(options: object): unknown };',
  ].join('\n'),
};

function route(...body: string[]) {
  return [
    "import express from 'express';",
    "import * as xpath from 'xpath';",
    "import { select1 } from 'xpath';",
    'declare const doc: unknown;',
    'const app = express();',
    "app.get('/users', (req, res) => {",
    ...body,
    '});',
  ].join('\n');
}

function findingLines(source: string) {
  const { typed } = lintBothWays(source, packages);
  return typed
    .filter((finding: LocatedFinding) => finding.ruleId === ruleId)
    .map((finding: LocatedFinding) => finding.line);
}

test('request data concatenated into an xpath expression is reported', () => {
  const source = route(
    `xpath.select("//user[name='" + req.query.name + "']", doc);`,
    'const name = req.body.name;',
    'xpath.evaluate(`//user[name="${name}"]`, doc, null, 0, null);',
    `xpath.parse("//user[id='" + req.params.id + "']").select({ node: doc });`,
    "select1('//user[@role=\"' + req.get('x-role') + '\"]', doc);",
    "require('xpath').select('//user[@id=' + req.query.id + ']', doc);",
    `const stored = xpath.parse("//user[id='" + req.params.id + "']");`,
    'stored.select({ node: doc });',
  );
  assert.deepEqual(findingLines(source), [7, 9, 10, 11, 12, 13]);
});

test('constant expressions, XPath variables and unrelated select methods are silent', () => {
  const source = route(
    'xpath.select(\'//user[name="admin"]\', doc);',
    "xpath.parse('//user[name=$name]').select({ node: doc, variables: { name: req.query.name } });",
    "const query = xpath.parse('//user[name=$name]');",
    'query.select({ node: doc, variables: { name: req.query.name } });',
    'const store = { select(text: string) { return text; } };',
    'store.select(`//user[name="${req.query.name}"]`);',
    'xpath.select(`//user[@id=${parseInt(req.query.id, 10)}]`, doc);',
  );
  assert.deepEqual(findingLines(source), []);
});
