import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { scanMarkupFiles } from '../../lib/accessibility/markup-files.js';
import { checkCode } from '../../lib/performance/cli/cli-scan.js';
import { accessibilityCommand } from '../../lib/performance/analysis/source-pillars.js';
import { scanVueTracking } from '../../lib/performance/frontend/template-tracking.js';
import { attachSiteFixes, loadBuilders } from '../../lib/performance/site-fix.js';
import { tempProject } from '../shared/temp-project.js';

test('Vue inventory failure keeps the shared security report available', async (context) => {
  const root = tempProject(context, {
    'tsconfig.json': JSON.stringify({ compilerOptions: { allowJs: true, types: [] }, files: ['index.ts'] }),
    'index.ts': 'export const version = 1;\n',
    'Component.vue': '<template><p>Example</p></template>',
    'loadwise.config.json': JSON.stringify({ rules: { 'template-raw-html-binding': 'off' } }),
  });
  execFileSync('git', ['init', '--quiet'], { cwd: root, windowsHide: true });
  execFileSync('git', ['-c', 'core.autocrlf=false', 'add', '.'], { cwd: root, windowsHide: true });
  const component = path.join(root, 'Component.vue');
  const lstat = fs.lstatSync;
  context.mock.method(fs, 'lstatSync', (...args: Parameters<typeof lstat>) => {
    if (args[0] === component) throw new Error('fixture cannot inspect Vue file');
    return lstat(...args);
  });
  const print = context.mock.method(console, 'log', () => undefined);
  context.mock.method(console, 'error', () => undefined);

  assert.equal(await checkCode(['-p', root, '--with', 'sec', '--json']), 2);
  const { performance, security } = JSON.parse(String(print.mock.calls.at(-1)?.arguments[0]));
  assert.equal(performance.code, 2);
  const performanceReport = JSON.parse(performance.stdout);
  assert.equal(performanceReport.scannedFiles, 1);
  assert.match(performanceReport.skippedFiles[0].reason, /fixture cannot inspect Vue file/);
  assert.equal(security.code, 0);
  const securityReport = JSON.parse(security.stdout);
  assert.equal(securityReport.scannedFiles, 1);
  assert.equal(securityReport.skippedFiles, undefined);
});

test('Vue reads both ordinary files and files at the size limit, and skips larger files', (context) => {
  const root = tempProject(context, {
    'Small.vue': '<template/>',
    'Limit.vue': '<template/>',
    'Oversized.VUE': '<template/>',
  });
  const ordinary = path.join(root, 'Small.vue');
  const limit = path.join(root, 'Limit.vue');
  const oversized = path.join(root, 'Oversized.VUE');
  fs.truncateSync(limit, 1 << 20);
  fs.truncateSync(oversized, (1 << 20) + 1);
  const analyzed: string[] = [];
  const report = scanMarkupFiles({
    roots: [],
    explicitFiles: [ordinary, limit, oversized],
    analyze(file) {
      analyzed.push(path.basename(file));
      return { findings: [] };
    },
    checker: 'performance',
  });
  assert.deepEqual(analyzed, ['Small.vue', 'Limit.vue']);
  assert.equal(report.scannedFiles, 2);
  assert.equal(report.skippedFiles?.length, 1);
  assert.match(report.skippedFiles?.[0].file ?? '', /Oversized\.VUE$/);
  assert.match(report.skippedFiles?.[0].reason ?? '', /Vue source exceeds the 1 MiB size limit/);
});

test('explicit markup limits Accessibility without dropping the configured shared Security scan', async (context) => {
  const root = tempProject(context, {
    'tsconfig.json': JSON.stringify({ compilerOptions: { allowJs: true, types: [] }, files: ['index.ts'] }),
    'index.ts': 'export const generateInviteCode = () => Math.random().toString(16).substring(2, 10);\n',
    Dockerfile: 'FROM node:latest\nUSER node\n',
    'Page.vue': '<template><p>Example</p></template>',
    'Other.vue': '<template><img src="preview.png" /></template>',
  });
  const print = context.mock.method(console, 'log', () => undefined);
  context.mock.method(console, 'error', () => undefined);
  const cwd = process.cwd();
  try {
    process.chdir(root);
    assert.equal(await checkCode(['Page.vue', '--with', 'sec', '--json'], undefined, {}, accessibilityCommand), 1);
    assert.equal(await checkCode(['Page.vue', '--with', 'sec', '--json']), 0);
  } finally {
    process.chdir(cwd);
  }
  const a11yReport = JSON.parse(String(print.mock.calls.at(-2)?.arguments[0]));
  const { accessibility, security } = a11yReport;
  assert.equal(accessibility.code, 0);
  assert.deepEqual(JSON.parse(accessibility.stdout).findings, []);
  assert.equal(security.code, 1);
  assert.deepEqual(
    JSON.parse(security.stdout)
      .findings.map(({ ruleId }: { ruleId: string }) => ruleId)
      .sort(),
    ['dockerfile-unpinned-base-image', 'insecure-random-for-secret'],
  );
  const perfReport = JSON.parse(String(print.mock.calls.at(-1)?.arguments[0]));
  assert.equal(perfReport.security.code, 0);
  assert.deepEqual(JSON.parse(perfReport.security.stdout).findings, []);
});

test('Vue fix previews omit a file that has grown past the scan limit', async (context) => {
  const source = '<template><div v-for="row in rows" :id="row.id"></div></template>';
  const root = tempProject(context, { 'Page.vue': source });
  const file = path.join(root, 'Page.vue');
  const { findings } = scanVueTracking(file, source);
  assert.equal(findings.length, 1);
  const unchanged = { ...findings[0] };
  const oversized = { ...findings[0] };
  await loadBuilders();
  attachSiteFixes([unchanged]);
  assert.ok(unchanged.fix);
  fs.truncateSync(file, (1 << 20) + 1);
  attachSiteFixes([oversized]);
  assert.equal(Boolean(oversized.fix), false);
});
