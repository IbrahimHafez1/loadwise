import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { withProgram } from '../performance/helpers.js';
import { createAnalyzer } from '../../lib/security/analyze.js';
import * as frontend from '../../lib/security/exposure/frontend-security.js';
import type { ProgramAdapter } from '../../lib/shared/types.js';
import type { LocatedFinding } from '../types/security.js';

const analyzeFile = createAnalyzer([
  {
    checks: {
      BinaryExpression: [frontend.checkAssignment],
      CallExpression: [frontend.checkCall],
      JsxAttribute: [frontend.checkJsxAttribute],
      PropertyAssignment: [frontend.checkProperty],
    },
  },
]);

function defaultFindingsOf(ruleId: string, source: string): LocatedFinding[] {
  return withProgram(
    source,
    {},
    (program: ProgramAdapter, sourceFile) =>
      analyzeFile(program, sourceFile).filter(
        (finding: LocatedFinding) => finding.ruleId === ruleId && !finding.contextualReason,
      ),
    { lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], jsx: ts.JsxEmit.Preserve },
  );
}

function assertCounts(ruleId: string, cases: readonly [string, number][]) {
  for (const [source, count] of cases) assert.equal(defaultFindingsOf(ruleId, source).length, count, source);
}

test('dom-xss-sink reads bracket members of DOM sinks and URL sources like dot members', () => {
  assertCounts('dom-xss-sink', [
    ["declare const el: HTMLElement;\nel['innerHTML'] = location.hash;", 1],
    ["declare const el: HTMLElement;\nel.innerHTML = location['hash'];", 1],
    ["declare const el: HTMLElement;\nel['insertAdjacentHTML']('beforeend', document['referrer']);", 1],
    ["document['write'](document.cookie);", 1],
    ['declare const el: HTMLElement;\nel["outerHTML"] = window[\'location\'].search;', 1],
    ["declare const el: HTMLElement; declare const key: 'innerHTML';\nel[key] = location.hash;", 0],
    ["const box = { innerHTML: '' };\nbox['innerHTML'] = location.hash;", 0],
    ["declare const el: HTMLElement;\nel['textContent'] = location.hash;", 0],
  ]);
});

test('frontend-storage-secret-token and postmessage-missing-origin-check read bracket calls', () => {
  assertCounts('frontend-storage-secret-token', [
    ["declare const token: string;\nlocalStorage['setItem']('accessToken', token);", 1],
    ["declare const token: string;\nwindow.localStorage['setItem']('refresh_token', token);", 1],
    ["declare const theme: string;\nlocalStorage['setItem']('theme', theme);", 0],
    ["const store = { setItem(key: string, value: string) {} };\nstore['setItem']('accessToken', 'x');", 0],
  ]);
  assertCounts('postmessage-missing-origin-check', [
    ["declare const token: string;\nwindow['postMessage']({ token }, '*');", 1],
    ["window['addEventListener']('message', (event) => { console.log(event['data']); });", 1],
    [
      "window['addEventListener']('message', (event) => { if (event['origin'] !== 'https://a.example') return; console.log(event.data); });",
      0,
    ],
    ["declare const token: string;\nwindow['postMessage']({ token }, 'https://a.example');", 0],
  ]);
});
