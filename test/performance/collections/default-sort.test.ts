import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lint } from '../helpers.js';

test('default numeric sort reports contextual advice only for proven arrays without a comparator', () => {
  const findings = lint(`/// <reference lib="es2023.array" />
    function rank(scores: number[], readonlyScores: readonly number[], mixedScores: (string | number)[],
      labels: string[], unspecific: unknown[], typedScores: Int16Array, custom: { sort(): number[] }) {
      scores.sort();
      readonlyScores.toSorted();
      scores.sort((left, right) => left - right);
      mixedScores.sort();
      labels.sort();
      unspecific.sort();
      typedScores.sort();
      custom.sort();
      scores.toSorted((left, right) => right - left);
      typedScores.toSorted();
      scores.sort?.();
    }
  `).filter(({ ruleId }) => ruleId === 'numeric-array-default-sort');

  assert.deepEqual(
    findings.map(({ line, column }) => [line, column]),
    [
      [4, 14],
      [5, 22],
    ],
  );
  assert.ok(findings.every(({ contextualReason, fix }) => contextualReason && !fix));
});
