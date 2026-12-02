// Runs Loadwise against the recall benchmark in bench/recall/ (public pre-fix advisories +
// deliberately vulnerable app) and verifies that every expected rule fires at its target line.
// Usage: node dist/bench/recall/runner.js [--case <id> ...] [--json]

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { Finding, Pillar } from '../../lib/shared/types.js';
import { packagePath } from '../../lib/shared/package-root.js';

interface RecallOptions {
  caseIds: string[];
  json?: boolean;
}

interface RecallCase {
  id: string;
  project: string;
  pillar: Pillar;
  ruleId: string;
  file: string;
  line: number;
  controlFile?: string;
  mode?: 'polyglot';
}

interface RecallManifest {
  cases: RecallCase[];
}

interface CaseResult extends RecallCase {
  matched: boolean;
}

interface ControlResult {
  id: string;
  pillar: Pillar;
  ruleId: string;
  file: string;
  lines: (number | undefined)[];
}

const RECALL_DIR = packagePath('bench/recall');
const MANIFEST_PATH = path.join(RECALL_DIR, 'manifest.json');
const CLI_PATH = packagePath('dist/bin/loadwise.js');
const PILLAR_KEYS = {
  perf: 'performance',
  rel: 'reliability',
  maint: 'maintainability',
  sec: 'security',
  a11y: 'accessibility',
} as const satisfies Record<Pillar, string>;

function parseArgs(argv: readonly string[]): RecallOptions {
  const options: RecallOptions = { caseIds: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--case') {
      const caseId = argv[++i];
      if (!caseId || caseId.startsWith('-')) throw new Error('--case requires a case ID.');
      options.caseIds.push(caseId);
    } else if (argv[i] === '--json') options.json = true;
  }
  return options;
}

interface CheckerReport {
  findings?: Finding[];
  scannedFiles?: number;
  skippedFiles?: 0 | unknown[];
}

type CombinedReport = Partial<Record<(typeof PILLAR_KEYS)[Pillar], CheckerReport | null>>;

function scanProject(projectDir: string, pillar: Pillar, polyglotFiles?: readonly string[]): Finding[] {
  if (polyglotFiles && pillar !== 'perf' && pillar !== 'rel')
    throw new Error(`Unsupported polyglot recall checker: ${pillar}.`);
  const args = polyglotFiles
    ? [pillar, 'polyglot', ...polyglotFiles, '--json']
    : ['check', projectDir, '--only', pillar, '--json', '--include-contextual'];
  const result = spawnSync(
    process.execPath,
    [CLI_PATH, ...args],
    // Source checkers report relative to their working directory. Use the fixture
    // so every checker reports relative to the same project.
    { cwd: projectDir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  const incomplete = `Incomplete scan for ${path.basename(projectDir)} (${pillar})`;
  if (result.error) throw new Error(`${incomplete}: ${result.error.message}`);
  if (result.status !== 0 && result.status !== 1) {
    const reason = result.signal ? `signal ${result.signal}` : `exit status ${result.status}`;
    const details = result.stderr.trim();
    throw new Error(`${incomplete}: ${reason}${details ? `\n${details}` : ''}`);
  }
  const parsed: (CheckerReport & CombinedReport) | null = result.stdout.trim() ? JSON.parse(result.stdout) : null;
  const findings = polyglotFiles ? parsed?.findings : parsed?.[PILLAR_KEYS[pillar]]?.findings;
  if (!Array.isArray(findings)) throw new Error(`${incomplete}: missing checker findings.`);
  if (polyglotFiles && parsed?.scannedFiles !== polyglotFiles.length) {
    throw new Error(
      `${incomplete}: expected ${polyglotFiles.length} polyglot source files; scanned ${parsed?.scannedFiles ?? 'unknown'}.`,
    );
  }
  if (polyglotFiles && parsed?.skippedFiles && parsed.skippedFiles.length) {
    throw new Error(`${incomplete}: checker reported skipped polyglot files.`);
  }
  return findings;
}

function caseProjectDir(entry: RecallCase): string {
  return path.join(RECALL_DIR, 'cases', entry.project);
}

function polyglotTargets(projectDir: string, entry: RecallCase): string[] | undefined {
  if (entry.mode !== 'polyglot') return;
  // With no other fixture inputs, the reported total proves that both files were scanned.
  const files = entry.controlFile ? [entry.file, entry.controlFile] : [entry.file];
  return files.map((file) => {
    const target = path.resolve(projectDir, file.replaceAll('\\', '/'));
    if (!fs.statSync(target, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`Missing polyglot recall file ${entry.project}/${file}.`);
    }
    return target;
  });
}

function findingsAtFile(entry: RecallCase, file: string, findings: Finding[]): Finding[] {
  const projectDir = caseProjectDir(entry);
  const expectedFile = path.resolve(projectDir, file.replaceAll('\\', '/'));
  return findings.filter(
    (finding: Finding) =>
      finding.ruleId === entry.ruleId &&
      finding.file !== undefined &&
      path.relative(expectedFile, path.resolve(projectDir, finding.file.replaceAll('\\', '/'))) === '',
  );
}

function evaluateCase(entry: RecallCase, findings: Finding[]): CaseResult {
  const matched = findingsAtFile(entry, entry.file, findings).some(
    (finding) => finding.line !== undefined && Math.abs(finding.line - entry.line) <= 1,
  );
  return { ...entry, matched };
}

function evaluateControl(entry: RecallCase, file: string, findings: Finding[]): ControlResult {
  if (!fs.existsSync(path.join(caseProjectDir(entry), file)))
    throw new Error(`Missing control file ${entry.project}/${file}`);
  return {
    id: entry.id,
    pillar: entry.pillar,
    ruleId: entry.ruleId,
    file,
    lines: findingsAtFile(entry, file, findings).map((finding) => finding.line),
  };
}

function main(argv: readonly string[]): number {
  const options = parseArgs(argv);
  const manifest: RecallManifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  for (const id of options.caseIds) {
    if (!manifest.cases.some((entry) => entry.id === id)) throw new Error(`Unknown recall case: ${id}.`);
  }
  const cases = options.caseIds.length
    ? manifest.cases.filter((entry) => options.caseIds.includes(entry.id))
    : manifest.cases;
  if (!cases.length) throw new Error('No recall cases in the manifest.');
  const findingsCache = new Map<string, Finding[]>();
  const results: CaseResult[] = [];
  const controls: ControlResult[] = [];

  for (const entry of cases) {
    const projectDir = caseProjectDir(entry);
    const polyglotFiles = polyglotTargets(projectDir, entry);
    const cacheKey = JSON.stringify([projectDir, entry.pillar, polyglotFiles]);
    const findings = findingsCache.get(cacheKey) ?? scanProject(projectDir, entry.pillar, polyglotFiles);
    findingsCache.set(cacheKey, findings);
    results.push(evaluateCase(entry, findings));
    if (entry.controlFile) controls.push(evaluateControl(entry, entry.controlFile, findings));
  }

  const hits = results.filter((r) => r.matched).length;
  const recall = Number((hits / results.length).toFixed(4));
  const failedControls = controls.filter(({ lines }) => lines.length > 0);

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          total: results.length,
          hits,
          missed: results.length - hits,
          recall,
          results,
          controls,
          controlFailures: failedControls.length,
        },
        null,
        2,
      ),
    );
  } else {
    for (const r of results) {
      console.log(`${r.matched ? 'PASS' : 'MISS'} [${r.pillar}/${r.ruleId}] ${r.id} (${r.file}:${r.line})`);
    }
    console.log(`\nRecall: ${hits}/${results.length} (${(recall * 100).toFixed(1)}%)`);
    for (const control of failedControls) {
      console.log(`CONTROL FAIL [${control.pillar}/${control.ruleId}] ${control.id} (${control.file})`);
    }
    if (controls.length) console.log(`Clean controls: ${controls.length - failedControls.length}/${controls.length}`);
  }
  return hits === results.length && !failedControls.length ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}
export { evaluateCase, main };
