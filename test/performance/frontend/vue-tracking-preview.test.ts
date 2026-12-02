import assert from 'node:assert/strict';
import test from 'node:test';
import { scanVueTracking, vueTrackingPreview } from '../../../lib/performance/frontend/template-tracking.js';

test('Vue tracking leaves v-pre loops untouched through transparent template wrappers', () => {
  const file = 'View.vue';
  const literalLoop = '    <div v-for="row in rows" :id="row.id"></div>';
  const activeLoop = '  <div v-for="row in rows" :id="row.id"></div>';
  for (const openBlock of ['<template>', '<template v-pre>']) {
    const source = [openBlock, '  <template v-pre>', literalLoop, '  </template>', activeLoop, '</template>'].join(
      '\n',
    );
    const { findings } = scanVueTracking(file, source);
    assert.deepEqual(
      findings.map(({ line }) => line),
      [5],
    );
    assert.equal(vueTrackingPreview(file, source, 3, literalLoop.indexOf('v-for') + 1), undefined);
    const preview = vueTrackingPreview(file, source, 5, activeLoop.indexOf('v-for') + 1);
    assert.equal(preview?.binding, 'row.id');
  }
});
