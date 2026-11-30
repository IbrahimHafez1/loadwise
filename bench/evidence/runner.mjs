// After building, run node bench/evidence/runner.mjs [--json].
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { compareOpenApi } from '../../dist/lib/performance/contracts/openapi.js';
import { inspectPlan } from '../../dist/lib/performance/evidence/plans.js';
import { packagePath } from '../../dist/lib/shared/package-root.js';

const migrationInputs = [
  ['bench/evidence/fixtures/postgres-breaking.sql', ['migration-breaking-drop', 'migration-index-not-concurrent']],
  ['test/performance/fixtures/sql/prisma-migration.sql', []],
  ['test/performance/fixtures/sql/drizzle-migration.sql', []],
];

function migrationCases() {
  const files = migrationInputs.map(([file]) => file);
  const cwd = packagePath('bench', 'evidence');
  const run = spawnSync(
    process.execPath,
    [
      packagePath('dist/bin/loadwise.js'),
      'rel',
      'migrations',
      ...files.map((file) => packagePath(file)),
      '--dialect',
      'postgres',
      '--json',
    ],
    { cwd, encoding: 'utf8', timeout: 30_000 },
  );
  if (run.error) throw run.error;
  if (![0, 1].includes(run.status) || !run.stdout) throw new Error(run.stderr || 'Migration check failed');
  const report = JSON.parse(run.stdout);
  const findings = report.findings.map((finding) => ({
    ...finding,
    file: path.relative(packagePath(), path.resolve(cwd, finding.file)).replaceAll(path.sep, '/'),
  }));
  if (report.scannedFiles !== files.length || findings.some((finding) => !files.includes(finding.file)))
    throw new Error('Migration report did not cover the requested fixtures');
  return migrationInputs.map(([file, expected]) => ({
    profile: 'migrations',
    id: file,
    expected,
    findings: findings.filter((finding) => finding.file === file),
  }));
}

function contractDocument(parameters = []) {
  return JSON.stringify({
    openapi: '3.0.0',
    paths: { '/orders': { get: { parameters, responses: { 200: { description: 'Orders' } } } } },
  });
}

function contractCases() {
  const original = contractDocument();
  const limit = { in: 'query', name: 'limit', schema: { type: 'integer' } };
  const revisions = [
    ['remove-order-operation', JSON.stringify({ openapi: '3.0.0', paths: {} }), ['api-removed-operation']],
    ['require-order-limit', contractDocument([{ ...limit, required: true }]), ['api-required-input']],
    ['add-optional-order-limit', contractDocument([limit]), []],
  ];
  return revisions.map(([id, revision, expected]) => ({
    profile: 'contracts',
    id,
    expected,
    findings: compareOpenApi(original, revision),
  }));
}

function planCases() {
  const load = (file) => JSON.parse(fs.readFileSync(packagePath('examples', file), 'utf8'));
  const plans = [
    ['postgres-selective-sequential-scan', load('postgres-plan.json'), ['pg-sequential-scan']],
    ['postgres-index-scan', { Plan: { 'Node Type': 'Index Scan', 'Actual Rows': 1, 'Actual Loops': 1 } }, []],
    ['mongo-selective-collection-scan', load('mongo-plan.json'), ['mongo-collection-scan']],
    [
      'mongo-index-scan',
      {
        executionStats: {
          executionSuccess: true,
          nReturned: 1,
          totalDocsExamined: 1,
          executionStages: { stage: 'FETCH', nReturned: 1, docsExamined: 1, inputStage: { stage: 'IXSCAN' } },
        },
      },
      [],
    ],
  ];
  return plans.map(([id, document, expected]) => ({
    profile: 'plans',
    id,
    expected,
    findings: inspectPlan(document).findings,
  }));
}

const profiles = {};
const cases = [...migrationCases(), ...contractCases(), ...planCases()].map(({ profile, id, expected, findings }) => {
  const summary = (profiles[profile] ??= {
    expectedFindings: 0,
    matchedFindings: 0,
    unexpectedFindings: 0,
    cleanControls: 0,
    passedControls: 0,
  });
  const unmatched = findings.map(({ ruleId }) => ruleId);
  const missing = expected.filter((ruleId) => {
    const index = unmatched.indexOf(ruleId);
    if (index === -1) return true;
    unmatched.splice(index, 1);
    return false;
  });
  const passed = missing.length === 0 && unmatched.length === 0;
  summary.expectedFindings += expected.length;
  summary.matchedFindings += expected.length - missing.length;
  summary.unexpectedFindings += unmatched.length;
  if (expected.length === 0) {
    summary.cleanControls++;
    if (passed) summary.passedControls++;
  }
  return { profile, id, expected, findings, missing, unexpected: unmatched, passed };
});

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ profiles, cases }, null, 2));
} else {
  for (const entry of cases) console.log(`${entry.passed ? 'PASS' : 'FAIL'} [${entry.profile}] ${entry.id}`);
  for (const [profile, summary] of Object.entries(profiles)) {
    console.log(
      `${profile}: ${summary.matchedFindings}/${summary.expectedFindings} expected findings, ` +
        `${summary.passedControls}/${summary.cleanControls} clean controls, ${summary.unexpectedFindings} unexpected findings`,
    );
  }
}
process.exitCode = cases.every(({ passed }) => passed) ? 0 : 1;
