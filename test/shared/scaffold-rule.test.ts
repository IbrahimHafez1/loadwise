import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { packagePath } from '../../lib/shared/package-root.js';
import { parsePage } from '../../scripts/rule-docs.js';
import { tempDirectory } from './temp-project.js';

const registry = 'lib/maintainability/rule-ids.ts';
const schema = 'schema/loadwise.config.schema.json';
const ruleId = 'array-iteration-example';
const description = 'Use Set<T> for {curly} inputs.';
const page = 'docs/rules/maintainability/' + ruleId + '.md';
const regression = 'test/maintainability/' + ruleId + '.test.ts';

function fixture(context: TestContext): string {
  const root = tempDirectory(context, 'loadwise-scaffold-');
  for (const relative of [registry, schema, page, regression]) {
    fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
  }
  for (const relative of [registry, schema]) fs.copyFileSync(packagePath(relative), path.join(root, relative));
  return root;
}

function scaffold(root: string, id = ruleId) {
  return spawnSync(
    process.execPath,
    [packagePath('dist/scripts/scaffold-rule.js'), '--id', id, '--description', description, '--impact', 'medium'],
    { cwd: root, encoding: 'utf8', windowsHide: true },
  );
}

test('scaffolding writes a canonical maintainability page, positive/control tests, and sorted rule metadata', (context) => {
  const root = fixture(context);
  const create = scaffold(root);
  assert.equal(create.status, 0, create.stderr);
  const pageText = fs.readFileSync(path.join(root, page), 'utf8');
  const canonical = parsePage('maintainability/' + ruleId + '.md', pageText);
  assert.equal(canonical.id, ruleId);
  assert.equal(canonical.impact, 'medium');
  assert.equal(canonical.description, description);
  assert.ok(pageText.includes('Use Set\\<T\\> for \\{curly\\} inputs.'));
  assert.match(pageText, /\{\/\* Add a failing example.* \*\/\}/);
  assert.doesNotMatch(pageText, /<!--/);
  const starter = fs.readFileSync(path.join(root, regression), 'utf8');
  assert.match(starter, /test\.todo.*positive/);
  assert.match(starter, /test\.todo.*control/);
  const updated = fs.readFileSync(path.join(root, registry), 'utf8');
  assert.match(updated, /'array-iteration-example',\s*'data-access-boundary'/);
  assert.match(updated, /'array-iteration-example': 'medium',\s*'data-access-boundary'/);
  const schemaText = fs.readFileSync(path.join(root, schema), 'utf8');
  assert.equal([...schemaText.matchAll(/"array-iteration-example"/g)].length, 2);
});

test('scaffolding refuses duplicate IDs, invalid names, and existing destinations before editing metadata', (context) => {
  const root = fixture(context);
  const originalRegistry = fs.readFileSync(path.join(root, registry), 'utf8');
  const originalSchema = fs.readFileSync(path.join(root, schema), 'utf8');
  for (const id of ['large-module', '../write-elsewhere', 'array-repeated-membership']) {
    assert.equal(scaffold(root, id).status, 2, id);
  }
  fs.writeFileSync(path.join(root, regression), 'existing author work');
  const refused = scaffold(root);
  assert.equal(refused.status, 2, refused.stderr);
  assert.match(refused.stderr, /already exists/i);
  assert.equal(fs.readFileSync(path.join(root, registry), 'utf8'), originalRegistry);
  assert.equal(fs.readFileSync(path.join(root, schema), 'utf8'), originalSchema);
  assert.equal(fs.readFileSync(path.join(root, regression), 'utf8'), 'existing author work');
  assert.ok(!fs.existsSync(path.join(root, page)));
});
