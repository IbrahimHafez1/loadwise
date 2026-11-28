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
import { discoverWorkspaces, isWithin } from '../shared/workspaces.js';
import { checkSwallowedErrors } from './swallowed-errors.js';
import type { Finding } from '../shared/types.js';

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
  for (const folder of folders) if (!kept.some((parent) => isWithin(parent, folder))) kept.push(folder);
  return kept;
}

const partialSelections = new Map<string, boolean>();

// Whether the workspace configs leave out a package of the monorepo around them, as a `--workspace`
// selection does.
function selectsSomePackages(configs: readonly string[]): boolean {
  const key = configs.map(normalizedPath).sort().join('\0');
  let partial = partialSelections.get(key);
  if (partial !== undefined) return partial;
  partial = false;
  const selected = new Set(configs.map(normalizedPath));
  const packageFolder = path.dirname(path.resolve(configs[0]));
  const repository = repositoryRoot(packageFolder);
  for (let folder = path.dirname(packageFolder); isWithin(repository, folder); folder = path.dirname(folder)) {
    const { packages } = discoverWorkspaces(folder);
    if (packages.length) {
      partial = packages.some(({ config }) => !selected.has(normalizedPath(config)));
      break;
    }
    if (folder === repository || path.dirname(folder) === folder) break;
  }
  partialSelections.set(key, partial);
  return partial;
}

interface VisitedConfig {
  config: string;
  scope?: string;
  // A config file named on the command line.
  explicit?: boolean;
  fileNames: readonly string[];
  project: string | readonly string[] | undefined;
}

// The folders to sweep for one visited config. A folder input sweeps that folder. A config named on
// the command line lists exactly what it checks, so only the folders holding its sources are swept.
// The packages of a whole monorepo sweep the repository, scripts between the packages included;
// packages picked with `--workspace` sweep their own folders.
function sweptFolders({ config, scope, explicit, fileNames, project }: VisitedConfig): string[] {
  if (explicit) {
    return holdingFolders(
      fileNames.filter((file) => implementationFile.test(file) && (!scope || isWithin(scope, file))),
    );
  }
  if (scope) return [scope];
  const folder = path.dirname(path.resolve(config));
  const workspaceConfigs = typeof project === 'string' ? [] : (project ?? []);
  return workspaceConfigs.length && selectsSomePackages(workspaceConfigs) ? [folder] : [repositoryRoot(folder)];
}

function checkStandaloneFile(absolute: string): Finding[] {
  const sourceFile = bundled.createSourceFile(
    absolute,
    fs.readFileSync(absolute, 'utf8'),
    bundled.ScriptTarget.Latest,
    true,
  );
  const relative = relativeToProject(absolute).replaceAll('\\', '/');
  const findings = withSyntax(bundled, () => checkSwallowedErrors(sourceFile, relative));
  const hasReviewComments = reviewMarkers.some((marker) => sourceFile.text.includes(marker));
  return findings.map((finding) => {
    const reason = hasReviewComments ? reviewedReason(sourceFile, (finding.line ?? 1) - 1, finding.ruleId) : undefined;
    return { ...finding, file: absolute, ...(reason && { contextualReason: reason }) };
  });
}

// `roots` are the folders to list; `isScanned` takes an absolute file name and says whether any
// program analyzed it. Findings carry their absolute file name.
function standaloneFindings(roots: Iterable<string>, isScanned: (file: string) => boolean): Finding[] {
  const checked = new Set<string>();
  const findings: Finding[] = [];
  for (const root of roots) {
    for (const relative of listFiles(root)) {
      const absolute = path.resolve(root, relative);
      const key = normalizedPath(absolute);
      if (!implementationFile.test(relative) || checked.has(key) || isScanned(absolute) || isVendoredMinified(absolute))
        continue;
      checked.add(key);
      findings.push(...checkStandaloneFile(absolute));
    }
  }
  return findings;
}

export { standaloneFindings, repositoryRoot, sweptFolders };
