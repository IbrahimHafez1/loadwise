import assert from 'node:assert/strict';
import test from 'node:test';

import { assertUniqueMarkers, markersInSource } from '../../bench/detection/runner.js';

const locations = (project: string, file: string, source: string) =>
  markersInSource(project, file, source).map(({ kind, ruleId, line }) => `${kind} ${ruleId}:${line}`);

test('detection markers count only inside comments', () => {
  const source = [
    "const label = '// expect: sync-fs-in-handler';",
    'const note = `clean-next: sync-fs-in-handler`;',
    'fs.readFileSync(file); // expect: sync-fs-in-handler',
    '/* clean-next: sync-fs-in-handler */',
    'fs.existsSync(file);',
  ].join('\n');

  assert.deepEqual(locations('demo', 'handler.ts', source), [
    'expect sync-fs-in-handler:3',
    'clean sync-fs-in-handler:5',
  ]);
});

test('detection markers in JSX text are not cases, but JSX comments are', () => {
  const source = [
    'export const View = () => (',
    '  <div>',
    '    expect: jsx-rule',
    '    {/* expect-next: jsx-rule */}',
    '    <img src="a.png" />',
    '  </div>',
    ');',
  ].join('\n');

  assert.deepEqual(locations('demo', 'view.tsx', source), ['expect jsx-rule:5']);
});

test('detection markers in Vue files come from template and script comments only', () => {
  const source = [
    '<template>',
    '  <li v-for="order in orders" v-if="order.paid">expect: vue-rule</li>',
    '  <!-- expect: vue-rule -->',
    '</template>',
    '<script setup lang="ts">',
    "const label = '<!-- clean: vue-rule -->';",
    'orders.value.filter(isPaid); // clean: vue-rule',
    '</script>',
  ].join('\n');

  assert.deepEqual(locations('demo', 'OrderList.vue', source), ['expect vue-rule:3', 'clean vue-rule:7']);
});

test('Vue attributes, interpolations, raw-text elements, style blocks and TSX text hold no markers', () => {
  const source = [
    '<!-- A <script> mentioned in a header comment. expect: vue-rule -->',
    '<template>',
    '  <li title="<!-- expect: vue-rule -->">{{ "<!-- expect: vue-rule -->" }}</li>',
    '  <textarea><!-- expect: vue-rule --></textarea>',
    '  <template v-for="order in orders"><li>{{ order.id }}</li></template>',
    '  <!-- clean: vue-rule -->',
    '</template>',
    '<script setup lang="tsx">',
    'const view = <p>// expect: vue-rule</p>; // clean: vue-rule',
    '</script>',
    '<style>',
    '/* expect: vue-rule */ <!-- expect: vue-rule -->',
    '</style>',
  ].join('\n');

  assert.deepEqual(locations('demo', 'OrderList.vue', source), [
    'expect vue-rule:1',
    'clean vue-rule:6',
    'clean vue-rule:9',
  ]);
});

test('Vue end tags need a real boundary, --!> closes a comment and lang is read from its own attribute', () => {
  const source = [
    '<template>',
    '  <!-- expect: vue-rule --!>',
    '  <p>text</template.not-an-end-tag> more</p>',
    '  <!-- clean: vue-rule -->',
    '</template>',
    `<script data-note=" lang='tsx'" lang="ts">`,
    'const total = <number>value; // clean: vue-rule',
    '</script:not-an-end-tag>',
    '// expect: vue-rule',
    '</script>',
  ].join('\n');

  assert.deepEqual(locations('demo', 'OrderList.vue', source), [
    'expect vue-rule:2',
    'clean vue-rule:4',
    'clean vue-rule:7',
    'expect vue-rule:9',
  ]);
});

test('an unsupported Vue script language fails instead of dropping markers', () => {
  assert.throws(
    () => markersInSource('demo', 'OrderList.vue', '<script lang="coffee">\n# expect: vue-rule\n</script>'),
    /Cannot read markers from OrderList\.vue: unsupported lang="coffee"\./,
  );
  assert.throws(
    () => markersInSource('demo', 'OrderList.vue', '<template lang="pug">\n//- expect: vue-rule\n</template>'),
    /Cannot read markers from OrderList\.vue: unsupported lang="pug"\./,
  );
});

test('an unterminated Vue comment fails instead of dropping markers', () => {
  assert.throws(
    () => markersInSource('demo', 'OrderList.vue', '<template>\n  <!-- expect: vue-rule\n</template>'),
    /Cannot read markers from OrderList\.vue: unterminated HTML comment\./,
  );
});

test('a duplicate detection marker for the same rule and location is rejected', () => {
  const source = ['// expect-next: sync-fs-in-handler', 'fs.readFileSync(file); // expect: sync-fs-in-handler'].join(
    '\n',
  );

  assert.throws(
    () => assertUniqueMarkers(markersInSource('demo', 'handler.ts', source)),
    /Duplicate marker for sync-fs-in-handler demo\/handler\.ts:2\./,
  );
  assert.doesNotThrow(() =>
    assertUniqueMarkers(markersInSource('demo', 'handler.ts', '// expect-next: rule-a expect-next: rule-b\nwork();')),
  );
});
