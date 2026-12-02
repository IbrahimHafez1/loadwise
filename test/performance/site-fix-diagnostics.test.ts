import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { attachSiteFixes, loadBuilders } from '../../lib/performance/site-fix.js';
import type { Finding } from '../../lib/shared/types.js';

test('a failed builder import warns once and the next load retries', async (context) => {
  const diagnostic = context.mock.method(console, 'error', () => {});
  const hook = registerHooks({
    resolve(specifier, details, nextResolve) {
      if (specifier === './site-fixes/sync-calls.js') throw new Error('test-private-import-detail');
      return nextResolve(specifier, details);
    },
  });
  try {
    assert.deepEqual(await Promise.all([loadBuilders(), loadBuilders()]), [undefined, undefined]);
    const findings = [{ ruleId: 'missing-fix', message: 'Keep this finding' }];
    attachSiteFixes(findings);
    assert.deepEqual(findings, [{ ruleId: 'missing-fix', message: 'Keep this finding' }]);
  } finally {
    hook.deregister();
  }
  assert.equal(diagnostic.mock.callCount(), 1);
  assert.match(String(diagnostic.mock.calls[0].arguments[0]), /automatic fix builders/i);
  assert.doesNotMatch(String(diagnostic.mock.calls[0].arguments[0]), /test-private-import-detail/);
  const recovered = await loadBuilders();
  assert.ok(recovered?.size);
  assert.equal(diagnostic.mock.callCount(), 1);
});

test('throwing builders report the rule once while a declined edit stays quiet', async (context) => {
  const existing = await loadBuilders();
  assert.ok(existing);
  const failingRule = 'fixture-builder-failure';
  const declinedRule = 'fixture-builder-decline';
  existing.set(failingRule, () => {
    throw new Error('test-private-source-detail');
  });
  existing.set(declinedRule, () => undefined);
  context.after(() => {
    existing.delete(failingRule);
    existing.delete(declinedRule);
  });
  const diagnostic = context.mock.method(console, 'error', () => {});
  const findings: Finding[] = [failingRule, declinedRule, failingRule].map((ruleId) => ({
    ruleId,
    message: 'Fixture',
  }));
  attachSiteFixes(findings);
  assert.equal(diagnostic.mock.callCount(), 1);
  const message = String(diagnostic.mock.calls[0].arguments[0]);
  assert.match(message, /fixture-builder-failure/);
  assert.doesNotMatch(message, /test-private-source-detail|fixture-builder-decline/);
  assert.ok(findings.every((finding) => !finding.fix));
});

test('warnings name at most five distinct failing rules and count the rest', async (context) => {
  const registry = await loadBuilders();
  assert.ok(registry);
  const rules = Array.from({ length: 7 }, (_, index) => `fixture-failing-${index}`);
  for (const rule of rules) {
    registry.set(rule, () => {
      throw new Error('private detail');
    });
  }
  context.after(() => {
    for (const rule of rules) registry.delete(rule);
  });
  const diagnostic = context.mock.method(console, 'error', () => {});
  attachSiteFixes(rules.map((ruleId) => ({ ruleId, message: 'Fixture' })));
  const warnings = diagnostic.mock.calls.map((call) => String(call.arguments[0]));
  assert.equal(warnings.length, 6);
  for (const [index, rule] of rules.slice(0, 5).entries()) assert.ok(warnings[index]?.includes(rule));
  assert.match(warnings[5] ?? '', /2 more rules/);
});
