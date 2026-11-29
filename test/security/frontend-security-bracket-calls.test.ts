import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withProgram } from '../performance/helpers.js';
import { createAnalyzer } from '../../lib/security/analyze.js';
import { checkCall } from '../../lib/security/exposure/frontend-security.js';
import type { ProgramAdapter } from '../../lib/shared/types.js';
import type { LocatedFinding } from '../types/security.js';

const analyzeFile = createAnalyzer([{ checks: { CallExpression: [checkCall] } }]);

function findingCount(ruleId: string, source: string): number {
  return withProgram(
    source,
    {},
    (program: ProgramAdapter, sourceFile) =>
      analyzeFile(program, sourceFile).filter((finding: LocatedFinding) => finding.ruleId === ruleId).length,
    { lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] },
  );
}

function assertCounts(ruleId: string, cases: readonly [string, number][]) {
  for (const [source, count] of cases) assert.equal(findingCount(ruleId, source), count, source);
}

test('frontend-storage-secret-token reads bracket calls with literal method names only', () => {
  assertCounts('frontend-storage-secret-token', [
    ["declare const token: string;\nlocalStorage['setItem']('accessToken', token);", 1],
    ["declare const token: string;\nwindow.sessionStorage[`setItem`]('refresh_token', token);", 1],
    ["declare const token: string;\n(localStorage!['setItem' as const])('accessToken', token);", 1],
    ["declare const theme: string;\nlocalStorage['setItem']('theme', theme);", 0],
    ["declare const method: 'setItem';\nlocalStorage[method]('accessToken', 'x');", 0],
    ["const store = { setItem(key: string, value: string) {} };\nstore['setItem']('accessToken', 'x');", 0],
  ]);
});

test('postmessage-missing-origin-check reads bracket postMessage calls', () => {
  assertCounts('postmessage-missing-origin-check', [
    ["declare const token: string;\nwindow['postMessage']({ token }, '*');", 1],
    ["declare const token: string;\nwindow['postMessage']({ token }, 'https://a.example');", 0],
    ["declare const method: 'postMessage';\nwindow[method]({}, '*');", 0],
    ["const channel = { postMessage(message: unknown, origin: string) {} };\nchannel['postMessage']({}, '*');", 0],
  ]);
});

test('postmessage-missing-origin-check reads bracket message listeners and event members', () => {
  const listener = (body: string) => `window['addEventListener']('message', (event) => { ${body} });`;
  assertCounts('postmessage-missing-origin-check', [
    [listener('console.log(event.data);'), 1],
    [listener("console.log(event['data']);"), 1],
    ["window.addEventListener('message', (event) => { console.log(event['data']); });", 1],
    [listener("if (event['origin'] !== 'https://a.example') return; console.log(event.data);"), 0],
    [listener("if (event['source'] !== window.parent) return; console.log(event['data']);"), 0],
    // A computed key may be the sender check, so the handler is left alone.
    ["declare const key: 'origin';\n" + listener('if (event[key]) console.log(event.data);'), 0],
    ["declare const method: 'addEventListener';\nwindow[method]('message', (event: Event) => {});", 0],
    ["self['addEventListener']('message', (event) => { console.log(event.data); });", 0],
  ]);
});
