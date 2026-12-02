import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { scanProjectFiles } from '../../lib/security/files/index.js';
import { tempProject } from '../shared/temp-project.js';

test('Vue and Svelte report actual raw template sinks without changing interpolation or sanitizer behavior', (context) => {
  const root = tempProject(context, {
    'Preview.vue': [
      "<script setup>import Purify from 'dompurify';</script>",
      '<template>',
      '  <div v-html="preview"></div>',
      '  <div v-html="Purify.sanitize(preview)"></div>',
      '  <div v-html="\'static notice\'"></div>',
      '  <div v-pre><span v-html="ignored"></span></div>',
      '  <div>{{ preview }}</div>',
      '  <!-- <div v-html="comment"></div> -->',
      '</template>',
    ].join('\n'),
    'Preview.svelte': [
      "<script>import Purify from 'dompurify';</script>",
      '<div>{@html preview}</div>',
      '<div>{@html Purify.sanitize(preview)}</div>',
      '<div>{@html "static notice"}</div>',
      '<div>{preview}</div>',
      '<!-- {@html comment} -->',
    ].join('\n'),
  });
  const report = scanProjectFiles([root]);
  const findings = report.findings.filter(({ ruleId }) => ruleId === 'template-raw-html-binding');
  assert.deepEqual(
    findings.map(({ line }) => line),
    [2, 3],
  );
  assert.ok(findings.every(({ contextualReason, fix }) => contextualReason && !fix));
});

test('Vue Options API imports are module-local, while script setup exposes imports to the template', (context) => {
  const root = tempProject(context, {
    'Options.vue': [
      "<script>import Purify from 'dompurify';",
      'export default { data: () => ({ Purify: { sanitize: () => "preview" } }) };',
      '</script>',
      '<template><div v-html="Purify.sanitize(preview)"></div></template>',
    ].join('\n'),
    'Setup.vue': [
      "<script setup>import Purify from 'dompurify';</script>",
      '<template><div v-html="Purify.sanitize(preview)"></div></template>',
    ].join('\n'),
  });
  const report = scanProjectFiles([root]);
  assert.deepEqual(
    report.findings
      .filter(({ ruleId }) => ruleId === 'template-raw-html-binding')
      .map(({ file }) => path.basename(file ?? '')),
    ['Options.vue'],
  );
});

test('unsupported Vue templates report incomplete security coverage without raw HTML tokens', (context) => {
  const root = tempProject(context, {
    'tsconfig.json': JSON.stringify({ include: ['app.ts'] }),
    'app.ts': 'export const preview = "example";',
    'Preview.vue': '<template lang="pug">p Preview</template>',
  });
  const bin = path.resolve('dist/bin/loadwise.js');
  for (const args of [['sec'], ['perf', '--with', 'sec']]) {
    const run = spawnSync(process.execPath, [bin, ...args, '--json'], {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(run.status, 2, run.stderr);
    const result = JSON.parse(run.stdout);
    if (result.security) assert.equal(result.security.code, 2);
    const report = result.security ? JSON.parse(result.security.stdout) : result;
    assert.equal(report.skippedFiles.length, 1);
    assert.equal(path.basename(report.skippedFiles[0].file), 'Preview.vue');
    assert.match(report.skippedFiles[0].reason, /lang="pug"/);
  }
});
