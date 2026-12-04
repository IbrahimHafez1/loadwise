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

test('dynamic components keep their missing-key finding without deriving identity from props', () => {
  const file = 'View.vue';
  const source = `<template>
<component v-for="row in rows" :is="Row" :id="row.kind"></component>
<div v-for="row in rows" :id="row.id"></div>
</template>`;
  const { findings } = scanVueTracking(file, source);
  assert.deepEqual(
    findings.map(({ line }) => line),
    [2, 3],
  );
  const [component, native] = findings;
  assert.ok(component?.line && component.column);
  assert.ok(native?.line && native.column);
  assert.equal(vueTrackingPreview(file, source, component.line, component.column), undefined);
  assert.equal(vueTrackingPreview(file, source, native.line, native.column)?.binding, 'row.id');
});

test('a Vue 2 template loop whose element children all bind a key is not reported', () => {
  const source = `<template>
<ul>
  <template v-for="row in rows">
    <li :key="row.id">{{ row.name }}</li>
    <li v-bind:key="row.id + '-sep'" class="sep"></li>
  </template>
</ul>
</template>`;
  assert.deepEqual(scanVueTracking('View.vue', source).findings, []);
});

test('template loops are left alone because the key placement depends on the Vue major version', () => {
  // Vue 2 rejects a key on <template> and Vue 3 requires it there; Loadwise does not know which one the project uses.
  const source = `<template>
<ul>
  <template v-for="row in rows">
    <li :key="row.id">{{ row.name }}</li>
    <li class="sep"></li>
  </template>
  <template v-for="row in rows">{{ row.name }}</template>
  <li v-for="row in rows">{{ row.name }}</li>
</ul>
</template>`;
  assert.deepEqual(
    scanVueTracking('View.vue', source).findings.map(({ line }) => line),
    [8],
  );
});

test('an unkeyed element loop nested in a keyed template loop is still reported', () => {
  const source = `<template>
<template v-for="group in groups">
  <section :key="group.id">
    <p v-for="item in group.items">{{ item.name }}</p>
  </section>
</template>
</template>`;
  assert.deepEqual(
    scanVueTracking('View.vue', source).findings.map(({ line }) => line),
    [4],
  );
});
