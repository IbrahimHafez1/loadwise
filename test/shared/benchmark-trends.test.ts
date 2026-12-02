import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyTrend, findComparableBenchmark, summarizeTimings } from '../../scripts/benchmark-trends.js';

test('three benchmark timings retain a median and their observed range', () => {
  assert.deepEqual(summarizeTimings([25, 20, 22]), { median: 22, minimum: 20, maximum: 25 });
});

test('timing trends distinguish a noisy overlap from changes outside observed ranges', () => {
  const baseline = { median: 22, minimum: 20, maximum: 25 };
  assert.equal(classifyTrend({ median: 25, minimum: 23, maximum: 28 }, baseline), 'within observed noise');
  assert.equal(classifyTrend({ median: 29, minimum: 27, maximum: 31 }, baseline), 'slower');
  assert.equal(classifyTrend({ median: 16, minimum: 13, maximum: 18 }, baseline), 'faster');
  assert.equal(classifyTrend(baseline), 'baseline');
});

test('benchmarks in the same environment start a new baseline when the workload changes', () => {
  const previous = { benchmark: 'scanner', workloadId: 'original', samples: [], median: 22, minimum: 20, maximum: 25 };
  const changed = { ...previous, workloadId: 'changed', median: 32, minimum: 30, maximum: 35 };
  assert.equal(findComparableBenchmark(previous, [previous]), previous);
  assert.equal(classifyTrend(changed, findComparableBenchmark(changed, [previous])), 'baseline');
});
