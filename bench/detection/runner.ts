// Per-rule detection quality: scans the bench/recall/cases/detection-* projects and reports, for
// each rule, expected hits, missed positives and false positives. High-impact rules print in their
// own table so an aggregate total cannot hide a regression in one of them.
// Usage: node dist/bench/detection/runner.js [--rule <id> ...] [--json] [--expected bench/detection/known-failures.json]

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import type { Finding, Pillar } from '../../lib/shared/types.js';
import { packagePath } from '../../lib/shared/package-root.js';

interface RuleEntry {
  ruleId: string;
  pillar: Pillar;
  highImpact?: boolean;
  projects: string[];
}

interface Marker {
  kind: 'expect' | 'clean';
  ruleId: string;
  project: string;
  file: string;
  line: number;
}

interface Location {
  project: string;
  file: string;
  line: number;
  message?: string;
}

interface RuleResult {
  ruleId: string;
  pillar: Pillar;
  highImpact: boolean;
  expected: number;
  hits: number;
  missed: Location[];
  negatives: number;
  falsePositives: Location[];
}

const CASES_DIR = packagePath('bench/recall/cases');
// manifest.json holds the performance rules; each other checker keeps its rules in manifest-<checker>.json.
const MANIFEST_DIRECTORY = packagePath('bench/detection');
const MANIFEST_NAME = /^manifest(?:-[a-z0-9]+)?\.json$/;
const CLI_PATH = packagePath('dist/bin/loadwise.js');
const PILLAR_KEYS: Record<Pillar, string> = {
  perf: 'performance',
  rel: 'reliability',
  maint: 'maintainability',
  sec: 'security',
  a11y: 'accessibility',
};
const SOURCE_EXTENSION = /\.[cm]?[jt]sx?$/;
// The performance scan also reads Vue single-file components; the other checkers do not count them.
const PERF_SOURCE_EXTENSION = /\.(?:[cm]?[jt]sx?|vue)$/;
const MARKER = /\b(expect|clean)(-next)?: ([a-z0-9-]+)/g;
// Same tolerance as the recall runner: a finding may anchor on the statement or its first argument line.
const LINE_TOLERANCE = 1;
// Each scan is its own CLI process and some checkers start workers, so leave half the cores free.
const SCAN_CONCURRENCY = Math.max(1, Math.floor(os.availableParallelism() / 2));

interface Options {
  ruleIds: string[];
  json: boolean;
  expectedPath?: string;
}

function parseArgs(argv: readonly string[]): Options {
  const options: Options = { ruleIds: [], json: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') options.json = true;
    else if (argv[i] === '--rule') {
      const ruleId = argv[++i];
      if (!ruleId || ruleId.startsWith('-')) throw new Error('--rule requires a rule ID.');
      options.ruleIds.push(ruleId);
    } else if (argv[i] === '--expected') {
      options.expectedPath = argv[++i];
      if (!options.expectedPath || options.expectedPath.startsWith('-'))
        throw new Error('--expected requires a file path.');
    } else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  return options;
}

function failureKey(ruleId: string, location: Location): string {
  return `${ruleId} ${location.project}/${location.file}:${location.line}`;
}

// The known-failures file lists the misses and false positives the current rules still have, in the same
// `MISS <rule> <project>/<file>:<line>` and `FP ...` form the runner prints, so CI fails only on new ones.
function readKnownFailures(file: string): Set<string> {
  const parsed: { failures?: unknown } = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(parsed.failures) || !parsed.failures.every((failure) => typeof failure === 'string'))
    throw new Error(`${file} must hold a "failures" array of strings.`);
  return new Set(parsed.failures);
}

function sourceFiles(projectDir: string, extension = SOURCE_EXTENSION): string[] {
  return fs
    .readdirSync(projectDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && extension.test(entry.name))
    .map((entry) => path.relative(projectDir, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .filter((file) => !file.split('/').includes('node_modules'))
    .sort();
}

function readMarkers(project: string): Marker[] {
  const projectDir = path.join(CASES_DIR, project);
  const markers: Marker[] = [];
  for (const file of sourceFiles(projectDir, PERF_SOURCE_EXTENSION)) {
    const lines = fs.readFileSync(path.join(projectDir, file), 'utf8').split(/\r?\n/);
    lines.forEach((text, index) => {
      for (const [, kind, next, ruleId] of text.matchAll(MARKER)) {
        const markerKind = kind === 'expect' ? 'expect' : 'clean';
        markers.push({ kind: markerKind, ruleId, project, file, line: index + 1 + (next ? 1 : 0) });
      }
    });
  }
  return markers;
}

interface CheckerReport {
  findings?: Finding[];
  scannedFiles?: number;
  skippedFiles?: unknown[];
}

function pillarFindings(project: string, pillar: Pillar, output: Record<string, CheckerReport | undefined>): Finding[] {
  const projectDir = path.join(CASES_DIR, project);
  const incomplete = `Incomplete scan for ${project} (${pillar})`;
  const report = output[PILLAR_KEYS[pillar]];
  if (!report || !Array.isArray(report.findings)) throw new Error(`${incomplete}: missing checker findings.`);
  const expectedFiles = sourceFiles(projectDir, pillar === 'perf' ? PERF_SOURCE_EXTENSION : SOURCE_EXTENSION).length;
  if (report.scannedFiles !== expectedFiles)
    throw new Error(`${incomplete}: expected ${expectedFiles} source files; scanned ${report.scannedFiles}.`);
  if (Array.isArray(report.skippedFiles) && report.skippedFiles.length)
    throw new Error(`${incomplete}: checker reported skipped files.`);
  return report.findings;
}

// One CLI run per project covers every pillar its rules need, so no project starts the CLI twice.
function scanProject(project: string, pillars: readonly Pillar[]): Promise<[Pillar, Finding[]][]> {
  const projectDir = path.join(CASES_DIR, project);
  const args = [CLI_PATH, 'check', projectDir, '--only', pillars.join(','), '--json', '--include-contextual'];
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      args,
      { cwd: projectDir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        // Exit code 1 only means the scan reported findings.
        if (error && error.code !== 1) {
          reject(new Error(`Incomplete scan for ${project}: ${stderr.trim() || error.message}`));
          return;
        }
        try {
          const output = JSON.parse(stdout);
          resolve(pillars.map((pillar) => [pillar, pillarFindings(project, pillar, output)]));
        } catch (parseError) {
          reject(parseError);
        }
      },
    );
  });
}

async function scanProjects(pillarsByProject: Map<string, Set<Pillar>>): Promise<Map<string, Finding[]>> {
  const findings = new Map<string, Finding[]>();
  const queue = [...pillarsByProject];
  const scanNext = async (): Promise<void> => {
    for (let entry = queue.shift(); entry; entry = queue.shift()) {
      const [project, pillars] = entry;
      for (const [pillar, found] of await scanProject(project, [...pillars]))
        findings.set(`${project}\0${pillar}`, found);
    }
  };
  await Promise.all(Array.from({ length: Math.min(SCAN_CONCURRENCY, queue.length) }, scanNext));
  return findings;
}

function evaluateRule(rule: RuleEntry, markers: Marker[], findings: Map<string, Finding[]>): RuleResult {
  const ruleMarkers = markers.filter((marker) => marker.ruleId === rule.ruleId);
  const expects = ruleMarkers.filter((marker) => marker.kind === 'expect');
  if (!expects.length) throw new Error(`Rule ${rule.ruleId} has no expect markers.`);
  const ruleFindings = rule.projects.flatMap((project) =>
    (findings.get(`${project}\0${rule.pillar}`) ?? []).flatMap(({ ruleId, file, line, message }) =>
      ruleId === rule.ruleId && file && line ? [{ project, file: file.replaceAll('\\', '/'), line, message }] : [],
    ),
  );
  const near = (location: Location, marker: Marker) =>
    location.project === marker.project &&
    location.file === marker.file &&
    Math.abs(location.line - marker.line) <= LINE_TOLERANCE;
  const missed = expects.filter((marker) => !ruleFindings.some((location) => near(location, marker)));
  const falsePositives = ruleFindings.filter((location) => !expects.some((marker) => near(location, marker)));
  return {
    ruleId: rule.ruleId,
    pillar: rule.pillar,
    highImpact: rule.highImpact === true,
    expected: expects.length,
    hits: expects.length - missed.length,
    missed: missed.map(({ project, file, line }) => ({ project, file, line })),
    negatives: ruleMarkers.length - expects.length,
    falsePositives,
  };
}

function printTable(title: string, results: RuleResult[]): void {
  console.log(`\n${title}`);
  const ruleWidth = Math.max(...results.map((result) => result.ruleId.length)) + 2;
  console.log(
    'rule'.padEnd(ruleWidth) + 'TP'.padStart(5) + 'missed'.padStart(8) + 'FP'.padStart(5) + 'negatives'.padStart(11),
  );
  for (const result of results) {
    console.log(
      result.ruleId.padEnd(ruleWidth) +
        `${result.hits}/${result.expected}`.padStart(5) +
        String(result.missed.length).padStart(8) +
        String(result.falsePositives.length).padStart(5) +
        String(result.negatives).padStart(11),
    );
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const options = parseArgs(argv);
  const manifest: { rules: RuleEntry[] } = {
    rules: fs
      .readdirSync(MANIFEST_DIRECTORY)
      .filter((name) => MANIFEST_NAME.test(name))
      .sort()
      .flatMap((name): RuleEntry[] => JSON.parse(fs.readFileSync(path.join(MANIFEST_DIRECTORY, name), 'utf8')).rules),
  };
  for (const ruleId of options.ruleIds) {
    if (!manifest.rules.some((rule) => rule.ruleId === ruleId)) throw new Error(`Unknown detection rule: ${ruleId}.`);
  }
  const rules = options.ruleIds.length
    ? manifest.rules.filter((rule) => options.ruleIds.includes(rule.ruleId))
    : manifest.rules;
  const projects = [...new Set(manifest.rules.flatMap((rule) => rule.projects))];
  const markers = projects.flatMap(readMarkers);
  for (const marker of markers) {
    const owner = manifest.rules.find((rule) => rule.ruleId === marker.ruleId);
    if (!owner?.projects.includes(marker.project))
      throw new Error(`Marker for unlisted rule ${marker.ruleId} in ${marker.project}/${marker.file}:${marker.line}.`);
  }
  const pillarsByProject = new Map<string, Set<Pillar>>();
  for (const rule of rules) {
    for (const project of rule.projects)
      pillarsByProject.set(project, (pillarsByProject.get(project) ?? new Set<Pillar>()).add(rule.pillar));
  }
  const known = options.expectedPath ? readKnownFailures(options.expectedPath) : undefined;
  const findings = await scanProjects(pillarsByProject);
  const results = rules.map((rule) => evaluateRule(rule, markers, findings));
  const failing = results.filter((result) => result.missed.length || result.falsePositives.length);
  const failures = results.flatMap((result) => [
    ...result.missed.map((miss) => `MISS ${failureKey(result.ruleId, miss)}`),
    ...result.falsePositives.map((fp) => `FP ${failureKey(result.ruleId, fp)}`),
  ]);
  const unexpected = known ? failures.filter((failure) => !known.has(failure)) : failures;
  const evaluated = new Set(rules.map((rule) => rule.ruleId));
  const fixed = known
    ? [...known].filter((failure) => evaluated.has(failure.split(' ')[1]) && !failures.includes(failure))
    : [];
  const caseCount = results.reduce((sum, result) => sum + result.expected + result.negatives, 0);
  const comparisonSet = `${rules.length} rules, ${pillarsByProject.size} projects, ${caseCount} cases`;

  if (options.json) {
    console.log(
      JSON.stringify(
        { comparisonSet, results, failingRules: failing.map((result) => result.ruleId), unexpected, fixed },
        null,
        2,
      ),
    );
  } else {
    console.log(`Comparison set: ${comparisonSet}.`);
    printTable(
      'High-impact rules',
      results.filter((result) => result.highImpact),
    );
    printTable(
      'Other rules',
      results.filter((result) => !result.highImpact),
    );
    const mark = (failure: string) => (known?.has(failure) ? ' (known)' : '');
    for (const result of failing) {
      for (const miss of result.missed) {
        const failure = `MISS ${failureKey(result.ruleId, miss)}`;
        console.log(`${failure}${mark(failure)}`);
      }
      for (const fp of result.falsePositives) {
        const failure = `FP ${failureKey(result.ruleId, fp)}`;
        console.log(`${failure}${mark(failure)} ${fp.message ?? ''}`.trimEnd());
      }
    }
    for (const failure of fixed) console.log(`FIXED ${failure}: remove it from ${options.expectedPath}.`);
    const totals = results.reduce(
      (sum, result) => ({
        hits: sum.hits + result.hits,
        expected: sum.expected + result.expected,
        falsePositives: sum.falsePositives + result.falsePositives.length,
      }),
      { hits: 0, expected: 0, falsePositives: 0 },
    );
    console.log(`\nTotal: ${totals.hits}/${totals.expected} expected hits, ${totals.falsePositives} false positives.`);
    if (known)
      console.log(
        `${unexpected.length} unexpected, ${failures.length - unexpected.length} known, ${fixed.length} fixed.`,
      );
  }
  return unexpected.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  main(process.argv.slice(2)).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 2;
    },
  );
}
export { main };
