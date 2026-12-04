// The swallowed-error rule only reads syntax, so it can also check the project's source files that no
// TypeScript program analyzed (plain JavaScript without `allowJs`, scripts outside `include`)
// without building a second program. The scan runs this once, after every program has run.
import fs from 'node:fs';
import path from 'node:path';
import * as bundled from 'typescript';
import { withSyntax } from '../performance/engine/compiler.js';
import { relativeToProject, reviewedReason, reviewMarkers } from '../performance/analysis/review-context.js';
import { listFiles } from '../maintainability/cli/inputs.js';
import { isVendoredMinified } from '../shared/analysis/execution-context.js';
import { isPathInsideOrEqual } from '../shared/system/path-inside.js';
import { checkSwallowedErrors, swallowedErrorApplies } from './swallowed-errors.js';
import { recordUnparsedFile } from '../shared/reporting/flow-skips.js';
import { locateDiagnostic, remainingSyntaxFailures } from '../shared/analysis/valid-javascript.js';
import type { Finding, SkippedFile } from '../shared/types.js';
import { normalizeSlashes, relativePosix } from '../shared/system/posix-path.js';

const implementationFile = /(?<!\.d)\.[cm]?[jt]sx?$/i;

function normalizedPath(file: string): string {
  const resolved = path.resolve(file);
  return process.platform === 'linux' ? resolved : resolved.toLowerCase();
}

// Scripts and bundles can sit in folders with no tsconfig of their own, so the repository is the
// unit, not the config folder.
function repositoryRoot(configFolder: string): string {
  for (let folder = configFolder; ; folder = path.dirname(folder)) {
    if (fs.existsSync(path.join(folder, '.git'))) return folder;
    if (path.dirname(folder) === folder) return configFolder;
  }
}

// The shallowest folders that hold the given files.
function holdingFolders(files: readonly string[]): string[] {
  const folders = [...new Set(files.map((file) => path.dirname(path.resolve(file))))].sort(
    (left, right) => left.length - right.length,
  );
  const kept: string[] = [];
  for (const folder of folders) if (!kept.some((parent) => isPathInsideOrEqual(parent, folder))) kept.push(folder);
  return kept;
}

interface VisitedConfig {
  config: string;
  scope?: string;
  // A config file named on the command line.
  explicit?: boolean;
  fileNames: readonly string[];
}

// The folders to sweep for one visited config. A folder input sweeps that folder. A config named on
// the command line lists exactly what it checks, so only the folders holding its sources are swept.
// An unfiltered monorepo sweeps the repository, including scripts between the packages.
function sweptFolders({ config, scope, explicit, fileNames }: VisitedConfig): string[] {
  if (explicit) {
    return holdingFolders(
      fileNames.filter((file) => implementationFile.test(file) && (!scope || isPathInsideOrEqual(scope, file))),
    );
  }
  return [scope ?? repositoryRoot(path.dirname(path.resolve(config)))];
}

function checkStandaloneFile(absolute: string, skippedFiles: SkippedFile[]): Finding[] {
  const sourceFile = bundled.createSourceFile(
    absolute,
    fs.readFileSync(absolute, 'utf8'),
    bundled.ScriptTarget.Latest,
    true,
  );
  const relative = normalizeSlashes(relativeToProject(absolute));
  const diagnostics = remainingSyntaxFailures(
    absolute,
    sourceFile.parseDiagnostics ?? [],
    locateDiagnostic,
    sourceFile.text,
  );
  if (diagnostics.length) {
    if (!withSyntax(bundled, () => swallowedErrorApplies(sourceFile, relative))) return [];
    const file = relativePosix(process.cwd(), absolute);
    const positionOf = (start = 0) => sourceFile.getLineAndCharacterOfPosition(start);
    const failures = diagnostics.map(({ code, start }) => ({ code, line: positionOf(start).line }));
    recordUnparsedFile(skippedFiles, absolute, failures, (index) => {
      const { start, messageText } = diagnostics[index];
      const { line, character } = positionOf(start);
      const message = bundled.flattenDiagnosticMessageText(messageText, '\n');
      const reason = `${file}(${line + 1},${character + 1}) ${message}`;
      return { skipped: { file, reason }, note: `${reason} Skipped that file, which does not parse.` };
    });
    return [];
  }
  const findings = withSyntax(bundled, () => checkSwallowedErrors(sourceFile, relative));
  const hasReviewComments = reviewMarkers.some((marker) => sourceFile.text.includes(marker));
  return findings.map((finding) => {
    const reason = hasReviewComments ? reviewedReason(sourceFile, (finding.line ?? 1) - 1, finding.ruleId) : undefined;
    return { ...finding, file: absolute, ...(reason && { contextualReason: reason }) };
  });
}

// `roots` are the folders to list; `isScanned` takes an absolute file name and says whether any
// program analyzed it. Findings carry their absolute file name, and `checkedFiles` collects the files read.
function standaloneFindings(
  roots: Iterable<string>,
  isScanned: (file: string) => boolean,
  skippedFiles: SkippedFile[],
  excludedFiles: readonly string[] = [],
  checkedFiles = new Set<string>(),
): Finding[] {
  const checked = new Set(excludedFiles.map(normalizedPath));
  for (const { file } of skippedFiles) checked.add(normalizedPath(file));
  const findings: Finding[] = [];
  for (const root of roots) {
    for (const relative of listFiles(root)) {
      const absolute = path.resolve(root, relative);
      const key = normalizedPath(absolute);
      if (!implementationFile.test(relative) || checked.has(key) || isScanned(absolute) || isVendoredMinified(absolute))
        continue;
      checked.add(key);
      checkedFiles.add(absolute);
      findings.push(...checkStandaloneFile(absolute, skippedFiles));
    }
  }
  return findings;
}

export { standaloneFindings, sweptFolders };
