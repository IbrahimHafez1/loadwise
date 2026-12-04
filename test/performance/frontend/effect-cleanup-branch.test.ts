import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
import { effectCleanup, effectDisposes, releases } from '../../../lib/performance/frontend/effect-cleanup.js';

test('effect cleanup follows the same branch that registered a listener', () => {
  const fixtures = [
    ['if (visible) { acquire; cleanup; }', true],
    ['if (visible) { acquire; cleanup; }', false, true],
    ['acquire; cleanup;', false, true],
    [
      'if (visible) { acquire; return function* () { window.removeEventListener(eventName, listener, true); }; }',
      false,
    ],
    ['acquire; return function* () { window.removeEventListener(eventName, listener, true); };', false],
    ['if (visible) { acquire; window.addEventListener(eventName, listener); cleanup; }', false],
    ['if (visible) { acquire; callUnknownFunction(); cleanup; }', false],
    ['if (visible) { acquire; } else { cleanup; }', false],
    ['if (visible) { acquire; return unknownCleanup; }', false],
    ['if (visible) { acquire; if (abandon) return; cleanup; }', false],
    ['if (visible) { acquire; if (abandon) { cleanup; } }', false],
    ['if (visible) { acquire; return () => window.removeEventListener(eventName, listener, false); }', false],
    ['try { if (visible) { acquire; cleanup; } } finally { return; }', false],
  ] as const;
  const name = 'branch-effect-fixture.ts';
  for (const [fixture, expected, asyncEffect] of fixtures) {
    const body = fixture
      .replace('acquire;', 'window.addEventListener(eventName, listener, { capture: true, passive: true });')
      .replace('cleanup;', 'return () => window.removeEventListener(eventName, listener, { capture: true });');
    const source = ts.createSourceFile(
      name,
      `declare const window: EventTarget, eventName: string, listener: EventListener;
declare const visible: boolean, abandon: boolean;
${asyncEffect ? 'async ' : ''}function effect() { ${body} }`,
      ts.ScriptTarget.ES2022,
      true,
    );
    const options = { noLib: true, types: [] };
    const host = ts.createCompilerHost(options, true);
    host.getSourceFile = (file) => (file === name ? source : undefined);
    const checker = ts.createProgram([name], options, host).getTypeChecker();
    const effect = source.statements.find(ts.isFunctionDeclaration)?.body;
    assert.ok(effect);
    const findListener = (node: ts.Node): ts.CallExpression | undefined =>
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'addEventListener'
        ? node
        : ts.forEachChild(node, findListener);
    const listener = findListener(effect);
    assert.ok(listener);
    const cleanup = effectCleanup(effect);
    assert.equal(
      effectDisposes(cleanup, listener, checker, (release) =>
        releases(listener, 'removeEventListener', release, checker),
      ),
      expected,
      fixture,
    );
  }
});
