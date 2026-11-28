import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { examples, exampleFor } from '../../lib/maintainability/examples.js';
import { packagePath } from '../../lib/shared/package-root.js';

const libDirectory = packagePath('lib', 'maintainability');

function reportedRuleIds() {
  const ruleIds = new Set<string>();
  for (const name of fs.readdirSync(libDirectory, { recursive: true, encoding: 'utf8' })) {
    // Subfolders such as site-fixes hold fix builders, which report nothing.
    if (!name.endsWith('.ts') || name.startsWith('site-fixes') || name.startsWith('types')) continue;
    const source = fs.readFileSync(path.join(libDirectory, name), 'utf8');
    for (const match of source.matchAll(/ruleId: '([a-z-]+)'/g)) ruleIds.add(match[1]);
    for (const match of source.matchAll(/report\([^']*?'([a-z-]+)'/g)) ruleIds.add(match[1]);
  }
  return ruleIds;
}

test('every reported ruleId has a compact before/after example', () => {
  const ruleIds = reportedRuleIds();
  assert.ok(ruleIds.size >= 7, 'the scan should find every rule');
  for (const ruleId of ruleIds) {
    const example = exampleFor(ruleId);
    assert.ok(example, ruleId + ' has no example');
    for (const side of [example.before, example.after]) {
      assert.ok(side.length >= 2 && side.length <= 6, ruleId + ' example must be 2-6 lines');
    }
  }
});

test('examples do not describe rules that are never reported', () => {
  const ruleIds = reportedRuleIds();
  for (const ruleId of Object.keys(examples)) assert.ok(ruleIds.has(ruleId), ruleId + ' is not reported');
});
