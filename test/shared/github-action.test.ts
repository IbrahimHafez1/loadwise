import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import type { SpawnSyncOptionsWithStringEncoding } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { packageRoot } from '../../lib/shared/package-root.js';
import { tempDirectory } from './temp-project.js';

interface SarifResult {
  locations: { physicalLocation: { artifactLocation: { uri: string } } }[];
}

interface SarifReport {
  runs: { automationDetails: { id: string }; results: SarifResult[] }[];
}

const repository = packageRoot;
const action = path.join(repository, 'action.yml');
const runner = path.join(repository, 'dist/bin/github-action.js');
const stage = path.join(repository, 'dist/scripts/stage-action.js');

function runNode(script: string, args: readonly string[], options: Partial<SpawnSyncOptionsWithStringEncoding> = {}) {
  const result = spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    ...options,
  });
  assert.equal(result.status, 0, result.stderr);
  return result;
}

function fixture(context: TestContext) {
  const directory = tempDirectory(context, 'loadwise-action-');
  const project = path.join(directory, 'example app');
  const invocationLog = path.join(directory, 'invocations');
  const outputFile = path.join(directory, 'step-outputs');
  const observerDir = path.join(directory, '.observer');
  const observer = path.join(observerDir, 'observe.cjs');
  fs.mkdirSync(path.join(directory, '.git'));
  fs.mkdirSync(project);
  fs.mkdirSync(observerDir);
  fs.writeFileSync(path.join(observerDir, 'package.json'), '{"type":"commonjs"}\n');
  fs.writeFileSync(
    observer,
    "if (require('node:path').basename(process.argv[1] ?? '') === 'loadwise.js') {\n" +
      "  require('node:fs').appendFileSync(process.env.LOADWISE_TEST_INVOCATIONS, process.argv[2] + '\\n');\n" +
      '}\n',
  );
  fs.copyFileSync(path.join(repository, 'examples/slow.ts'), path.join(project, 'slow.ts'));
  fs.writeFileSync(path.join(project, 'tsconfig.json'), '{"include":["*.ts"]}');
  return {
    directory,
    project,
    run(overrides: Record<string, string> = {}) {
      const result = runNode(runner, [], {
        cwd: directory,
        env: {
          ...process.env,
          GITHUB_STEP_SUMMARY: '',
          NODE_OPTIONS: `--require "${observer.replaceAll('\\', '/')}"`,
          LOADWISE_TEST_INVOCATIONS: invocationLog,
          GITHUB_OUTPUT: outputFile,
          RUNNER_TEMP: directory,
          LOADWISE_CHECKERS: 'perf',
          LOADWISE_PATH: 'example app',
          LOADWISE_CHANGED_ONLY: 'false',
          LOADWISE_BASE_SHA: '',
          LOADWISE_FAIL_ON: '',
          LOADWISE_UPLOAD_SARIF: 'true',
          LOADWISE_ANNOTATIONS: 'true',
          ...overrides,
        },
      });
      const outputs = Object.fromEntries(
        fs
          .readFileSync(outputFile, 'utf8')
          .trim()
          .split(/\r?\n/)
          .map((line) => line.split(/=(.*)/).slice(0, 2)),
      );
      const invocations = fs.existsSync(invocationLog) ? fs.readFileSync(invocationLog, 'utf8').trim().split('\n') : [];
      return { ...result, outputs, invocations };
    },
  };
}

function fixtureGit(directory: string, ...args: string[]) {
  const result = spawnSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', ...args], {
    cwd: directory,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

test('changed-only derives each event base and falls back on missing or unusable history', (context) => {
  const fixtureRun = fixture(context);
  const git = (...args: string[]) => fixtureGit(fixtureRun.project, ...args);
  git('init', '-q');
  git('add', '--', '.');
  git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  fs.writeFileSync(path.join(fixtureRun.project, 'later.ts'), 'export const version = 1;\n');
  git('add', '--', '.');
  git('commit', '-q', '-m', 'head');
  const filename = path.join(fixtureRun.directory, '.event.json');
  function run(event: string, payload: unknown, override = '') {
    fs.writeFileSync(filename, JSON.stringify(payload));
    return fixtureRun.run({
      GITHUB_EVENT_NAME: event,
      GITHUB_EVENT_PATH: filename,
      LOADWISE_CHANGED_ONLY: 'true',
      LOADWISE_BASE_SHA: override,
      LOADWISE_UPLOAD_SARIF: 'false',
    });
  }
  for (const [event, payload] of [
    ['pull_request', { pull_request: { base: { sha: base } } }],
    ['push', { before: base }],
    ['merge_group', { merge_group: { base_sha: base } }],
  ] as const) {
    const result = run(event, payload);
    assert.equal(result.outputs['exit-code'], '0', event + ': ' + result.stderr);
    assert.doesNotMatch(result.stderr, /running a full scan/);
  }
  assert.equal(run('workflow_dispatch', {}, base).outputs['exit-code'], '0');
  for (const bad of ['', '0'.repeat(40), '1'.repeat(40), '--invalid']) {
    const result = run('push', { before: bad });
    assert.equal(result.outputs['exit-code'], '1', bad);
    assert.match(result.stderr, /running a full scan/);
    assert.doesNotMatch(result.stderr, /--invalid/);
  }
});

test('rollback and divergent pushes fall back instead of comparing an earlier common ancestor', (context) => {
  const actionRun = fixture(context);
  const git = (...args: string[]) => fixtureGit(actionRun.project, ...args);
  const apiFile = path.join(actionRun.project, 'openapi.json');
  const api = (paths: object) => JSON.stringify({ openapi: '3.0.0', info: { title: 'Demo', version: '1.0.0' }, paths });
  fs.writeFileSync(apiFile, api({}));
  git('init', '-q');
  git('add', '--', '.');
  git('commit', '-q', '-m', 'base with source');
  const ancestor = git('rev-parse', 'HEAD');
  git('rm', '--', 'slow.ts');
  fs.writeFileSync(apiFile, api({ '/demo': { get: { responses: { '200': { description: 'OK' } } } } }));
  git('add', '--', 'openapi.json');
  git('commit', '-q', '-m', 'previous push removed source');
  const previous = git('rev-parse', 'HEAD');

  const event = path.join(actionRun.directory, 'push.json');
  fs.writeFileSync(event, JSON.stringify({ before: previous }));
  const options = {
    GITHUB_EVENT_NAME: 'push',
    GITHUB_EVENT_PATH: event,
    LOADWISE_CHANGED_ONLY: 'true',
    LOADWISE_UPLOAD_SARIF: 'false',
    LOADWISE_ANNOTATIONS: 'false',
  };
  git('checkout', '--detach', '-q', ancestor);
  const gatedRollback = actionRun.run({ ...options, LOADWISE_CHECKERS: 'rel', LOADWISE_FAIL_ON: 'contract' });
  assert.equal(gatedRollback.outputs['exit-code'], '2', gatedRollback.stderr);
  assert.match(gatedRollback.stderr, /The contract-gated scan is incomplete/);
  const rollback = actionRun.run(options);
  assert.equal(rollback.outputs['exit-code'], '1', rollback.stderr);
  assert.match(rollback.stderr, /earlier commit is outside HEAD's history.*running a full scan/);
  assert.match(rollback.stdout, /^Scope: .* \(all files\)/m);

  fs.writeFileSync(path.join(actionRun.project, 'other.ts'), 'export const score = 1;\n');
  git('add', '--', 'other.ts');
  git('commit', '-q', '-m', 'divergent push');
  const divergent = actionRun.run(options);
  assert.equal(divergent.outputs['exit-code'], '1', divergent.stderr);
  assert.match(divergent.stderr, /earlier commit is outside HEAD's history.*running a full scan/);
  assert.match(divergent.stdout, /^Scope: .* \(all files\)/m);

  const override = actionRun.run({ ...options, LOADWISE_BASE_SHA: previous });
  assert.ok(['0', '1'].includes(override.outputs['exit-code']), override.stderr);
  assert.doesNotMatch(override.stderr, /running a full scan/);
  assert.match(override.stdout, new RegExp(`^Scope: .* \\(changed since ${previous}\\)`, 'm'));
});

test('changed-only contract gating reports an incomplete comparison when the base cannot be used', (context) => {
  const actionRun = fixture(context);
  const git = (...args: string[]) => fixtureGit(actionRun.project, ...args);
  const apiFile = path.join(actionRun.project, 'openapi.json');
  const api = (paths: object) => JSON.stringify({ openapi: '3.0.0', info: { title: 'Demo', version: '1.0.0' }, paths });
  fs.writeFileSync(apiFile, api({ '/demo': { get: { responses: { '200': { description: 'OK' } } } } }));
  git('init', '-q');
  git('add', '--', '.');
  git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  fs.writeFileSync(apiFile, api({}));
  git('add', '--', '.');
  git('commit', '-q', '-m', 'removed operation');
  const gates = { LOADWISE_CHECKERS: 'reliability', LOADWISE_CHANGED_ONLY: 'true', LOADWISE_FAIL_ON: 'contract' };
  const unavailable = '1'.repeat(40);
  const summary = path.join(actionRun.directory, 'incomplete-summary');
  const incomplete = actionRun.run({ ...gates, GITHUB_STEP_SUMMARY: summary, LOADWISE_BASE_SHA: unavailable });
  assert.deepEqual(incomplete.outputs, { 'exit-code': '2' });
  assert.match(incomplete.stderr, /cannot compare API contracts without a usable base commit/i);
  assert.deepEqual(incomplete.invocations, ['rel']);
  assert.match(fs.readFileSync(summary, 'utf8'), /\| reliability \| 0 \| 0 \| incomplete \|/);

  const text = { LOADWISE_UPLOAD_SARIF: 'false', LOADWISE_ANNOTATIONS: 'false' };
  const available = actionRun.run({ ...gates, ...text, LOADWISE_BASE_SHA: base });
  assert.equal(available.outputs['exit-code'], '1');
  assert.match(available.stdout, /api-removed-operation/);
  const sourceOnly = actionRun.run({ ...gates, ...text, LOADWISE_CHECKERS: 'perf', LOADWISE_BASE_SHA: unavailable });
  assert.equal(sourceOnly.outputs['exit-code'], '0');
  assert.match(sourceOnly.stderr, /running a full scan/);
  assert.doesNotMatch(sourceOnly.stderr, /cannot compare API contracts/);
});

test('an unavailable comparison follows the explicit config and skip selection', (context) => {
  const actionRun = fixture(context);
  const options = {
    LOADWISE_BASE_SHA: '1'.repeat(40),
    LOADWISE_CHANGED_ONLY: 'true',
    LOADWISE_CHECKERS: '',
    LOADWISE_CONFIG: 'scan config.json',
    LOADWISE_UPLOAD_SARIF: 'false',
    LOADWISE_ANNOTATIONS: 'false',
  };
  const config = path.join(actionRun.project, 'scan config.json');
  fs.writeFileSync(config, '{"checkers":["rel"]}');
  const selected = actionRun.run(options);
  assert.equal(selected.outputs['exit-code'], '2');
  assert.match(selected.stderr, /changed-only scan is incomplete/);

  const skipped = actionRun.run({ ...options, LOADWISE_SKIP: 'rel,maint,sec,a11y' });
  assert.equal(skipped.outputs['exit-code'], '1');
  assert.doesNotMatch(skipped.stderr, /changed-only scan is incomplete/);
  assert.deepEqual(skipped.invocations, ['rel', 'perf']);
});

test('changed-only keeps unavailable pull request and explicit base contract comparisons incomplete', (context) => {
  const actionRun = fixture(context);
  const git = (...args: string[]) => fixtureGit(actionRun.project, ...args);
  git('init', '-q');
  git('add', '--', '.');
  git('commit', '-q', '-m', 'head');
  const event = path.join(actionRun.directory, 'pull-request.json');
  const options = {
    GITHUB_EVENT_NAME: 'pull_request',
    GITHUB_EVENT_PATH: event,
    LOADWISE_CHANGED_ONLY: 'true',
    LOADWISE_CHECKERS: 'rel',
  };
  const unavailable = '1'.repeat(40);
  fs.writeFileSync(event, JSON.stringify({ pull_request: { base: { sha: unavailable } } }));
  for (const threshold of ['', 'all']) {
    const result = actionRun.run({ ...options, LOADWISE_FAIL_ON: threshold });
    assert.deepEqual(result.outputs, { 'exit-code': '2' });
    assert.match(result.stderr, /no usable base commit; running a full scan/);
    assert.match(result.stderr, /pull request base commit.*changed-only scan is incomplete/);
  }

  const valid = git('rev-parse', 'HEAD');
  fs.writeFileSync(event, JSON.stringify({ pull_request: { base: { sha: valid } } }));
  for (const [trigger, threshold] of [
    ['pull_request', ''],
    ['workflow_dispatch', 'all'],
  ]) {
    const result = actionRun.run({
      ...options,
      GITHUB_EVENT_NAME: trigger,
      LOADWISE_BASE_SHA: unavailable,
      LOADWISE_FAIL_ON: threshold,
    });
    assert.deepEqual(result.outputs, { 'exit-code': '2' });
    assert.match(result.stderr, /base-sha override.*changed-only scan is incomplete/);
  }

  const zeroSha = '0'.repeat(40);
  fs.writeFileSync(event, JSON.stringify({ pull_request: { base: { sha: zeroSha } } }));
  const zeroBase = actionRun.run(options);
  assert.deepEqual(zeroBase.outputs, { 'exit-code': '2' });
  assert.match(zeroBase.stderr, /pull request base commit.*changed-only scan is incomplete/);

  fs.writeFileSync(event, '{');
  const badPayload = actionRun.run({ ...options, LOADWISE_FAIL_ON: 'all' });
  assert.deepEqual(badPayload.outputs, { 'exit-code': '2' });
  assert.match(badPayload.stderr, /pull request base commit.*changed-only scan is incomplete/);

  const noPayload = actionRun.run({
    ...options,
    GITHUB_EVENT_NAME: 'pull_request_target',
    GITHUB_EVENT_PATH: path.join(actionRun.directory, 'missing-event.json'),
  });
  assert.deepEqual(noPayload.outputs, { 'exit-code': '2' });
  assert.match(noPayload.stderr, /pull request base commit.*changed-only scan is incomplete/);

  const zeroOverride = actionRun.run({
    ...options,
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    LOADWISE_BASE_SHA: zeroSha,
  });
  assert.deepEqual(zeroOverride.outputs, { 'exit-code': '2' });
  assert.match(zeroOverride.stderr, /base-sha override.*changed-only scan is incomplete/);

  fs.writeFileSync(event, JSON.stringify({ before: zeroSha }));
  const newBranch = actionRun.run({ ...options, GITHUB_EVENT_NAME: 'push' });
  assert.equal(newBranch.outputs['exit-code'], '0');
  assert.ok(newBranch.outputs['sarif-file']);
});

test('the action installs locked dependencies for its own source in a fresh runner directory', (context) => {
  const temp = tempDirectory(context);
  const runtime = runNode(stage, [], { env: { ...process.env, RUNNER_TEMP: temp } }).stdout.trim();
  assert.equal(path.dirname(runtime), temp);
  assert.deepEqual(
    fs.readFileSync(path.join(runtime, 'package-lock.json')),
    fs.readFileSync(path.join(repository, 'package-lock.json')),
  );
  assert.ok(fs.existsSync(path.join(runtime, 'dist/bin/github-action.js')));
  assert.ok(fs.existsSync(path.join(runtime, 'dist/lib/shared/check.js')));
  assert.ok(fs.existsSync(path.join(runtime, 'polyglot/performance/sgconfig.yml')));
  assert.ok(!fs.existsSync(path.join(runtime, 'dist/test')));
  assert.ok(!fs.existsSync(path.join(runtime, 'node_modules')));
  const metadata = fs.readFileSync(action, 'utf8');
  assert.match(metadata, /npm --prefix "\$runtime" ci --omit=dev/);
  assert.match(metadata, /--restore-cache "\$runtime"[^\n]*; then/);
  assert.match(metadata, /sarif_file: \$\{\{ steps\.loadwise\.outputs\.sarif-file \}\}/);
  assert.doesNotMatch(metadata, /npx|hashFiles/);
});

test('the composite exposes outputs and only post-processes a completed uncancelled scan', () => {
  const metadata = fs.readFileSync(action, 'utf8');
  assert.match(metadata, /outputs:\s+exit-code:[\s\S]*?value: \$\{\{ steps\.loadwise\.outputs\.exit-code \}\}/);
  assert.match(metadata, /sarif-file:[\s\S]*?value: \$\{\{ steps\.loadwise\.outputs\.sarif-file \}\}/);
  assert.match(
    metadata,
    /- name: Upload SARIF\n\s+if: .*?!cancelled\(\) && steps\.loadwise\.outcome == 'success' && steps\.loadwise\.outputs\.sarif-file != ''/,
  );
  assert.match(
    metadata,
    /- name: Apply loadwise exit code\n\s+if: .*?!cancelled\(\) && steps\.loadwise\.outcome == 'success' && steps\.loadwise\.outputs\.exit-code != '' && steps\.loadwise\.outputs\.exit-code != '0'/,
  );
  assert.match(metadata, /run: exit "\$LOADWISE_EXIT_CODE"/);

  const workflow = fs.readFileSync(path.join(repository, '.github/workflows/action-smoke.yml'), 'utf8');
  assert.match(workflow, /uses: \.\/\s+continue-on-error: true/);
  assert.match(workflow, /EXIT_CODE: \$\{\{ steps\.loadwise\.outputs\.exit-code \}\}/);
  assert.match(workflow, /SARIF_FILE: \$\{\{ steps\.loadwise\.outputs\.sarif-file \}\}/);
  assert.match(workflow, /upload-sarif: false/);
  assert.doesNotMatch(workflow, /security-events:/);
});

test('one report produces SARIF and annotations while preserving a findings exit code', (context) => {
  const { stdout, outputs, invocations } = fixture(context).run();
  assert.equal(outputs['exit-code'], '1');
  assert.deepEqual(invocations, ['perf']);
  assert.match(stdout, /^::warning file=example app\/slow\.ts,line=\d+,col=\d+,title=/m);
  const sarif: SarifReport = JSON.parse(fs.readFileSync(outputs['sarif-file'] ?? '', 'utf8'));
  assert.equal(sarif.runs.length, 1);
  assert.equal(sarif.runs[0].results.length, stdout.trim().split('\n').length);
  assert.equal(sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri, 'example%20app/slow.ts');
});

test('the action respects text-only output and the contract threshold', (context) => {
  const { stdout, outputs, invocations } = fixture(context).run({
    LOADWISE_UPLOAD_SARIF: 'false',
    LOADWISE_ANNOTATIONS: 'false',
    LOADWISE_FAIL_ON: 'contract',
  });
  assert.deepEqual(outputs, { 'exit-code': '0' });
  assert.deepEqual(invocations, ['perf']);
  assert.match(stdout, /^== Performance ==/m);
  assert.doesNotMatch(stdout, /^::warning/m);
});

test('invalid options report exit code 2 and no SARIF to upload', (context) => {
  const { stderr, outputs, invocations } = fixture(context).run({ LOADWISE_CHECKERS: 'unknown' });
  assert.match(stderr, /Unknown --only name/);
  assert.deepEqual(outputs, { 'exit-code': '2' });
  assert.deepEqual(invocations, []);
});

test('invalid skip selectors stay on a single diagnostic line', (context) => {
  const { stderr, outputs, invocations } = fixture(context).run({
    LOADWISE_CHECKERS: '',
    LOADWISE_SKIP: 'unknown\nchecker\u2028name',
  });
  assert.match(stderr, /Unknown --skip name "unknown\\nchecker name"/);
  assert.equal(stderr.trimEnd().split(/[\r\n\u0085\u2028\u2029]/).length, 1);
  assert.deepEqual(outputs, { 'exit-code': '2' });
  assert.deepEqual(invocations, []);
});

test('the Action logs invalid config errors as one escaped diagnostic', (context) => {
  const { stderr, outputs, invocations } = fixture(context).run({
    LOADWISE_CONFIG: 'missing\nconfig\u2028[example].json',
  });
  assert.match(stderr, /^Loadwise: .*missing\\u000aconfig\\u2028\\u005bexample\]\.json/);
  assert.equal(stderr.trimEnd().split(/[\r\n\u0085\u2028\u2029]/).length, 1);
  assert.deepEqual(outputs, { 'exit-code': '2' });
  assert.deepEqual(invocations, []);
});

test('the action accepts a project-relative config containing spaces and keeps one scan', (context) => {
  const actionRun = fixture(context);
  fs.writeFileSync(
    path.join(actionRun.project, 'settings with spaces.json'),
    '{"rules":{"array-repeated-find":"off"}}',
  );
  const { stdout, outputs, invocations } = actionRun.run({
    LOADWISE_CONFIG: 'settings with spaces.json',
    LOADWISE_IGNORE: 'array-repeated-membership\nreduce-copy-accumulator',
  });
  assert.doesNotMatch(stdout, /array-repeated-find|array-repeated-membership|reduce-copy-accumulator/);
  assert.ok(outputs['sarif-file']);
  assert.deepEqual(invocations, ['perf']);
});

test('the action resolves a relative baseline file containing spaces from the scan directory', (context) => {
  const actionRun = fixture(context);
  const baseline = path.join(actionRun.project, 'known findings.json');
  runNode(path.join(repository, 'dist/bin/loadwise.js'), [
    'check',
    '--only',
    'perf',
    '--write-baseline',
    baseline,
    '--',
    actionRun.project,
  ]);
  const result = actionRun.run({ LOADWISE_BASELINE: 'known findings.json' });
  assert.equal(result.outputs['exit-code'], '0');
  assert.doesNotMatch(result.stdout, /^::warning/m);
  assert.deepEqual(result.invocations, ['perf']);
});

test('action inputs preserve paths with spaces and repeated workspace scopes', (context) => {
  const actionRun = fixture(context);
  fs.rmSync(path.join(actionRun.project, 'tsconfig.json'));
  fs.rmSync(path.join(actionRun.project, 'slow.ts'));
  fs.writeFileSync(path.join(actionRun.project, 'package.json'), '{"private":true,"workspaces":["packages/*"]}');
  const packages = ['package one', 'package two', 'omitted'];
  for (const [index, name] of packages.entries()) {
    const directory = path.join(actionRun.project, 'packages', name);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: `fixture-${index}` }));
    fs.writeFileSync(path.join(directory, 'tsconfig.json'), '{"include":["*.ts"]}');
    fs.copyFileSync(path.join(repository, 'examples/slow.ts'), path.join(directory, 'slow.ts'));
  }
  const { stdout, outputs, invocations } = actionRun.run({
    LOADWISE_WORKSPACES: 'packages/package one\npackages/package two',
  });
  assert.match(stdout, /package one/);
  assert.match(stdout, /package two/);
  assert.doesNotMatch(stdout, /omitted/);
  assert.ok(outputs['sarif-file']);
  assert.ok(invocations.length > 0 && invocations.every((entry) => entry === 'perf'));
});

test('the job summary counts findings and skipped coverage without a second scan', (context) => {
  const actionRun = fixture(context);
  const summaryFile = path.join(actionRun.project, '../job-summary');
  const { stdout, outputs, invocations } = actionRun.run({
    GITHUB_STEP_SUMMARY: summaryFile,
    LOADWISE_CHECKERS: '',
    LOADWISE_SKIP: 'rel,maint,sec',
    LOADWISE_UPLOAD_SARIF: 'false',
    LOADWISE_ANNOTATIONS: 'false',
  });
  assert.equal(outputs['exit-code'], '1');
  assert.equal(outputs['sarif-file'], undefined);
  assert.deepEqual(invocations, ['perf']);
  assert.match(stdout, /finding\(s\)/);
  const summary = fs.readFileSync(summaryFile, 'utf8');
  assert.match(summary, /\| performance \| [1-9][0-9]* \| 0 \| complete \|/);
  assert.match(summary, /\| accessibility \| — \| — \| not-applicable \|/);
});

test('a checker failure preserves its exit code and withholds incomplete SARIF', (context) => {
  const actionRun = fixture(context);
  fs.writeFileSync(path.join(actionRun.project, 'tsconfig.json'), '{');
  const { outputs } = actionRun.run({ LOADWISE_CHECKERS: 'perf,maint' });
  assert.deepEqual(outputs, { 'exit-code': '2' });
});

test('a skipped checker exits successfully without scheduling an empty SARIF upload', (context) => {
  const actionRun = fixture(context);
  const directory = path.join(actionRun.project, 'docs');
  fs.mkdirSync(directory);
  const { outputs } = actionRun.run({ LOADWISE_PATH: directory });
  assert.deepEqual(outputs, { 'exit-code': '0' });
});

test('package uploads have stable categories distinct from sibling packages across checkouts', (context) => {
  const first = fixture(context);
  const second = fixture(context);
  fs.cpSync(first.project, path.join(path.dirname(first.project), 'another app'), { recursive: true });
  function categories(run: typeof first, scanPath: string) {
    const { outputs } = run.run({ LOADWISE_PATH: scanPath, LOADWISE_CHECKERS: 'perf,rel' });
    const sarif: SarifReport = JSON.parse(fs.readFileSync(outputs['sarif-file'] ?? '', 'utf8'));
    return sarif.runs.map(({ automationDetails }) => automationDetails.id);
  }
  const expected = ['loadwise/performance/example%20app/', 'loadwise/reliability/example%20app/'];
  assert.deepEqual(categories(first, 'example app'), expected);
  assert.deepEqual(categories(second, './example app'), expected);
  assert.deepEqual(categories(first, 'another app'), [
    'loadwise/performance/another%20app/',
    'loadwise/reliability/another%20app/',
  ]);
});

test('a completed clean scan uploads its empty results', (context) => {
  const actionRun = fixture(context);
  fs.writeFileSync(path.join(actionRun.project, 'slow.ts'), 'export const version = 1;\n');
  const { outputs } = actionRun.run();
  assert.equal(outputs['exit-code'], '0');
  const sarif: SarifReport = JSON.parse(fs.readFileSync(outputs['sarif-file'] ?? '', 'utf8'));
  assert.deepEqual(
    sarif.runs.map(({ results }) => results),
    [[]],
  );
});

test('the action stages and compiles an unbuilt git checkout without devDependencies', (context) => {
  const source = tempDirectory(context);
  const runnerTemp = tempDirectory(context);
  const copySource = (relative: string) => {
    const origin = path.join(repository, relative);
    const destination = path.join(source, relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.cpSync(origin, destination, {
      recursive: true,
      filter: (entry) => {
        const rel = path.relative(repository, entry).split(path.sep).join('/');
        if (rel.startsWith('lib/performance/vendor/')) return true;
        return !entry.endsWith('.js') && !entry.endsWith('.cjs');
      },
    });
  };
  for (const entry of [
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'tsconfig.action.json',
    'PERFORMANCE.md',
    'LICENSE',
    'bin',
    'lib',
    'agent',
    'polyglot',
    'schema',
    'examples',
    'scripts/stage-action.ts',
  ]) {
    copySource(entry);
  }
  const runtime = runNode(path.join(source, 'scripts/stage-action.ts'), [], {
    env: { ...process.env, RUNNER_TEMP: runnerTemp },
  }).stdout.trim();
  assert.equal(path.dirname(runtime), runnerTemp);
  assert.ok(!fs.existsSync(path.join(runtime, 'dist/bin/github-action.js')));
  assert.ok(fs.existsSync(path.join(runtime, 'tsconfig.json')));
  fs.symlinkSync(path.join(repository, 'node_modules'), path.join(runtime, 'node_modules'), 'junction');
  const tsc = path.join(repository, 'node_modules/typescript/bin/tsc');
  runNode(tsc, ['-p', path.join(runtime, 'tsconfig.action.json'), '--noCheck']);
  assert.ok(fs.existsSync(path.join(runtime, 'dist/bin/github-action.js')));
  assert.ok(fs.existsSync(path.join(runtime, 'dist/lib/shared/check.js')));
});

for (const build of ['prebuilt', 'source']) {
  test(`the Action stages only ${build} runtime files`, (context) => {
    const source = tempDirectory(context);
    const runnerTemp = tempDirectory(context);
    const prefix = build === 'prebuilt' ? 'dist/' : '';
    const extension = build === 'prebuilt' ? 'js' : 'ts';
    const expected = [
      'package.json',
      'package-lock.json',
      'polyglot/security/sgconfig.yml',
      'schema/loadwise.config.schema.json',
      'lib/performance/vendor/typescript/package.json',
      `${prefix}bin/github-action.${extension}`,
      `${prefix}lib/shared/check.${extension}`,
      ...(build === 'prebuilt' ? ['dist/polyglot/scan.js'] : ['tsconfig.json', 'tsconfig.action.json']),
    ];
    const omitted = [
      `${prefix}lib/shared/check.${extension}.map`,
      'examples/slow.ts',
      'docs/assets/cli-workflow.gif',
      'agent/hooks/check-edited-file.mjs',
      'PERFORMANCE.md',
    ];
    for (const file of [...expected, ...omitted]) {
      const target = path.join(source, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(
        target,
        file === 'package.json' ? '{"type":"module","files":["examples","dist/lib","!dist/**/*.map"]}' : '',
      );
    }
    const script = path.join(source, 'scripts/stage-action.ts');
    fs.mkdirSync(path.dirname(script));
    fs.copyFileSync(path.join(repository, 'scripts/stage-action.ts'), script);
    const runtime = runNode(script, [], { env: { ...process.env, RUNNER_TEMP: runnerTemp } }).stdout.trim();
    for (const file of expected) assert.ok(fs.existsSync(path.join(runtime, file)), file);
    for (const file of omitted) assert.equal(fs.existsSync(path.join(runtime, file)), false, file);
  });
}

test('runtime cleanup only removes a staged directory and leaves SARIF available for upload', (context) => {
  const runnerTemp = tempDirectory(context);
  const outside = tempDirectory(context);
  const runtime = fs.mkdtempSync(path.join(runnerTemp, 'loadwise-runtime-'));
  const outsideRuntime = fs.mkdtempSync(path.join(outside, 'loadwise-runtime-'));
  const reportDirectory = fs.mkdtempSync(path.join(runnerTemp, 'loadwise-report-'));
  const report = path.join(reportDirectory, 'loadwise.sarif');
  fs.writeFileSync(report, '{}');
  const sourceStage = path.join(repository, 'scripts/stage-action.ts');
  const env = { ...process.env, RUNNER_TEMP: runnerTemp };
  for (const target of [outsideRuntime, reportDirectory]) {
    const refused = spawnSync(process.execPath, [sourceStage, '--cleanup', target], { env, encoding: 'utf8' });
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /Expected a staged runtime directory/);
    assert.ok(fs.existsSync(target));
  }
  runNode(sourceStage, ['--cleanup', runtime], { env });
  assert.ok(!fs.existsSync(runtime));
  assert.equal(fs.readFileSync(report, 'utf8'), '{}');
  const metadata = fs.readFileSync(action, 'utf8');
  assert.match(metadata, /trap '.*--cleanup "\$runtime".*' EXIT/);
  assert.match(metadata, /Loadwise runtime setup took [^\n]+\n\s*scan_started=\$SECONDS/);
  const cacheCleanup = metadata.indexOf('--cleanup-cache');
  assert.ok(cacheCleanup > metadata.indexOf('actions/cache/save@'));
  assert.ok(cacheCleanup < metadata.indexOf('upload-sarif@'));
});

test('the runtime cache restores only a verified build for the same key', (context) => {
  const runnerTemp = tempDirectory(context);
  const env = { ...process.env, RUNNER_TEMP: runnerTemp, GITHUB_EVENT_NAME: 'push' };
  const outputs = (extra: Record<string, string> = {}): Record<string, string> =>
    Object.fromEntries(
      runNode(stage, ['--prepare-cache'], { env: { ...env, ...extra } })
        .stdout.trim()
        .split('\n')
        .map((line) => line.split(/=(.*)/s).slice(0, 2)),
    );
  const { key = '', directory = '', save } = outputs();
  assert.equal(directory, path.join(fs.realpathSync.native(runnerTemp), 'loadwise-runtime-cache'));
  assert.equal(save, 'true');
  assert.match(key, new RegExp(`-node${process.versions.node}-[0-9a-f]{64}$`));
  assert.equal(outputs().key, key);

  const coldRuntime = runNode(stage, [], { env }).stdout.trim();
  const dependency = path.join('node_modules', 'example', 'index.js');
  fs.mkdirSync(path.dirname(path.join(coldRuntime, dependency)), { recursive: true });
  fs.writeFileSync(path.join(coldRuntime, dependency), 'export {};\n');
  const restore = (runtime: string, cacheKey: string) =>
    spawnSync(process.execPath, [stage, '--restore-cache', runtime, cacheKey], { env, encoding: 'utf8' }).status;

  const missRuntime = runNode(stage, [], { env }).stdout.trim();
  assert.equal(restore(missRuntime, key), 1);
  runNode(stage, ['--store-cache', coldRuntime, key], { env });
  assert.equal(restore(missRuntime, `${key}-other`), 1);
  fs.appendFileSync(path.join(directory, dependency), '// tampered\n');
  assert.equal(restore(missRuntime, key), 1);
  assert.ok(!fs.existsSync(path.join(missRuntime, 'node_modules')));

  runNode(stage, ['--store-cache', coldRuntime, key], { env });
  const warmRuntime = runNode(stage, [], { env }).stdout.trim();
  assert.equal(restore(warmRuntime, key), 0);
  assert.equal(fs.readFileSync(path.join(warmRuntime, dependency), 'utf8'), 'export {};\n');

  runNode(stage, ['--cleanup-cache'], { env });
  assert.ok(!fs.existsSync(directory));
  const pullRequest = { GITHUB_EVENT_NAME: 'pull_request', GITHUB_REPOSITORY: 'owner/repo' };
  assert.equal(outputs({ ...pullRequest, LOADWISE_PR_HEAD_REPOSITORY: 'fork/repo' }).save, 'false');
  assert.equal(outputs({ ...pullRequest, LOADWISE_PR_HEAD_REPOSITORY: 'owner/repo' }).save, 'true');
});
