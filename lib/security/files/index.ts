// The file-based security checks: `loadwise sec` runs them over the project folder next to the
// TypeScript analysis.
import fs from 'node:fs';
import path from 'node:path';
import { listProjectFiles, searchTrackedText, isEnvFileName } from './project-files.js';
import { checkSecrets, tokenSearchPattern } from './secrets.js';
import { checkDockerfile, isDockerfile } from './dockerfile.js';
import { checkCompose, isComposeFile } from './compose.js';
import { checkComponentMarkup } from './component-markup.js';
import { checkKubernetes, isKubernetesCandidate, kubernetesRule } from './kubernetes.js';
import { isTestSource, testSourceReason } from '../file-context.js';
import { fileReviewReason } from './review-directive.js';
import * as examplesModule from '../examples/files.js';
const examples: Record<string, readonly [string, string]> = examplesModule.default;
import type { ScanResult, SkippedFile } from '../../shared/types.js';
import type { FileFinding } from '../types/file-finding.js';
import type { PathPredicate } from '../types/project-files.js';
import type { LoadwiseSettings } from '../../shared/types/settings.js';

const maxFileBytes = 1 << 20;
const binarySniffBytes = 8000;
const skippedExtensions = new Set(
  '.png .jpg .jpeg .gif .webp .ico .pdf .zip .gz .tgz .woff .woff2 .ttf .eot .mp3 .mp4 .wasm .map .lock .svg'.split(
    ' ',
  ),
);
const skippedNamePattern = /\.min\./i;
const skippedNames = new Set(['npm-shrinkwrap.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock']);
const exampleLanguages: Record<string, string> = {
  'committed-secret': 'dotenv',
  'compose-hardcoded-secret': 'yaml',
  'kubernetes-privileged-container': 'yaml',
  'template-raw-html-binding': 'html',
};
const componentFile = /\.(vue|svelte)$/i;
const yamlFile = /\.ya?ml$/i;

function kubernetesScanFilter(settings?: LoadwiseSettings, ignoredRules: readonly string[] = []): PathPredicate {
  const ignored = ignoredRules.includes(kubernetesRule);
  return (file) =>
    !ignored && yamlFile.test(file) && settings?.isRuleEnabled(kubernetesRule, process.cwd(), file) !== false;
}

function findingsFor(file: string, text: string): FileFinding[] {
  return [
    ...checkSecrets(file, text),
    ...(isDockerfile(file) ? checkDockerfile(file, text) : []),
    ...(isComposeFile(file) ? checkCompose(text, file) : []),
  ];
}

function completeFinding(file: string, finding: FileFinding, reviewedReason: string | undefined) {
  const [code, note] = examples[finding.ruleId];
  const contextualReason =
    reviewedReason ?? finding.contextualReason ?? (isTestSource(file) ? testSourceReason : undefined);
  return {
    file,
    ...finding,
    ...(contextualReason && { contextualReason }),
    example: { language: exampleLanguages[finding.ruleId] ?? 'dockerfile', code, note },
  };
}

function isNamedConfigFile(absolute: string) {
  const baseName = path.basename(absolute);
  return isEnvFileName(baseName) || isDockerfile(baseName) || isComposeFile(baseName);
}

function isSkippedFile(absolute: string) {
  const baseName = path.basename(absolute);
  return (
    skippedNames.has(baseName) ||
    skippedNamePattern.test(baseName) ||
    skippedExtensions.has(path.extname(baseName).toLowerCase()) ||
    absolute.split(path.sep).includes('node_modules')
  );
}

function includesMarkupCheck(file: string, shouldCheckMarkup: PathPredicate | undefined): boolean {
  return componentFile.test(file) && shouldCheckMarkup?.(file) !== false;
}

interface ProjectFileScan {
  isChangedFile?: PathPredicate;
  isIgnored?: PathPredicate;
  includeUntracked?: boolean;
  shouldCheckMarkup?: PathPredicate;
  shouldCheckKubernetes?: PathPredicate;
}

// In git, candidate files come from the file checks and the token search. Outside git every file is eligible.
function filesToRead(
  root: string,
  {
    isChangedFile,
    isIgnored,
    includeUntracked,
    shouldCheckMarkup,
    shouldCheckKubernetes = kubernetesScanFilter(),
  }: ProjectFileScan,
) {
  const { files, tracked, topLevelFiles, exclusions } = listProjectFiles(root, isIgnored, includeUntracked);
  const topLevelConfig = topLevelFiles.filter(isNamedConfigFile);
  if (isChangedFile) {
    // A changed-file scan already has a small candidate set and needs no repository-wide token
    // search.
    return [...files, ...topLevelConfig].filter((file) => isChangedFile(file) && !isSkippedFile(file));
  }
  if (!tracked) return files.filter((absolute) => !isSkippedFile(absolute));
  if (!files.length) return topLevelConfig.filter((file) => !isSkippedFile(file));
  const withTokens = searchTrackedText(root, tokenSearchPattern, exclusions);
  // A failed prefilter gives no information about the files it would have matched.
  const projectFiles = withTokens
    ? files.filter(
        (absolute) =>
          isNamedConfigFile(absolute) ||
          shouldCheckKubernetes(absolute) ||
          withTokens.has(absolute) ||
          includesMarkupCheck(absolute, shouldCheckMarkup),
      )
    : files;
  return [...new Set([...projectFiles, ...topLevelConfig])].filter((absolute) => !isSkippedFile(absolute));
}

function recordFileSkip(skippedFiles: Map<string, SkippedFile>, file: string, reason: string): void {
  if (skippedFiles.has(file)) return;
  skippedFiles.set(file, { file, reason });
  console.error(`Note: ${file}: ${reason}`);
}

function readScannedFile(absolute: string, noteComponentSkip?: (reason: string) => void) {
  try {
    const stat = fs.lstatSync(absolute, { throwIfNoEntry: false });
    if (!stat?.isFile()) return undefined;
    if (stat.size > maxFileBytes) {
      noteComponentSkip?.('Component exceeds the 1 MiB analysis limit.');
      return undefined;
    }
    const buffer = fs.readFileSync(absolute);
    return buffer.subarray(0, binarySniffBytes).includes(0) ? undefined : buffer.toString('utf8');
  } catch (error) {
    if (!noteComponentSkip) throw error;
    const reason = 'Component could not be read during raw HTML template analysis.';
    noteComponentSkip(reason);
    return undefined;
  }
}

function hasInfrastructureFiles(root: string) {
  const { files, topLevelFiles } = listProjectFiles(root);
  return [...files, ...topLevelFiles].some(
    (file) =>
      !isSkippedFile(file) &&
      (isNamedConfigFile(file) ||
        componentFile.test(file) ||
        (yamlFile.test(file) && isKubernetesCandidate(readScannedFile(file) ?? ''))),
  );
}

// Selected workspaces can share repository-level configuration files.
function scanProjectFiles(roots: readonly string[], scope: ProjectFileScan = {}): ScanResult {
  return scanFiles(
    roots.flatMap((root) => filesToRead(root, scope)),
    scope.shouldCheckMarkup,
    scope.shouldCheckKubernetes ?? kubernetesScanFilter(),
  );
}

function scanDockerfiles(paths: readonly string[], isIgnored?: PathPredicate): ScanResult {
  const files = paths.map((file) => path.resolve(file));
  for (const file of files) {
    if (!isDockerfile(path.basename(file)) || !fs.lstatSync(file, { throwIfNoEntry: false })?.isFile())
      throw new Error('Expected an existing Dockerfile: ' + file);
  }
  return scanFiles(
    files.filter((file) => !isIgnored?.(file) && !isSkippedFile(file)),
    () => false,
    () => false,
  );
}

function scanFiles(
  files: readonly string[],
  shouldCheckMarkup?: PathPredicate,
  shouldCheckKubernetes = kubernetesScanFilter(),
): ScanResult {
  const findings: ReturnType<typeof completeFinding>[] = [];
  const skippedFiles = new Map<string, SkippedFile>();
  let scannedFiles = 0;
  for (const absolute of new Set(files)) {
    const file = path.relative(process.cwd(), absolute).split(path.sep).join('/');
    const checkMarkup = includesMarkupCheck(absolute, shouldCheckMarkup);
    const noteComponentSkip = checkMarkup ? (reason: string) => recordFileSkip(skippedFiles, file, reason) : undefined;
    const text = readScannedFile(absolute, noteComponentSkip);
    if (text === undefined) continue;
    scannedFiles++;
    const fileFindings = findingsFor(file, text);
    const configuration = checkMarkup ? checkComponentMarkup(file, text) : undefined;
    if (configuration) {
      fileFindings.push(...configuration.findings);
      if (configuration.skipReason) recordFileSkip(skippedFiles, file, configuration.skipReason);
    }
    const kubernetes = shouldCheckKubernetes(absolute) ? checkKubernetes(text) : undefined;
    if (kubernetes) {
      fileFindings.push(...kubernetes.findings);
      if (kubernetes.skipReason) recordFileSkip(skippedFiles, file, kubernetes.skipReason);
    }
    if (!fileFindings.length) continue;
    const review = fileReviewReason(file, text);
    for (const finding of fileFindings) findings.push(completeFinding(file, finding, review?.(finding)));
  }
  findings.sort((first, second) => first.file.localeCompare(second.file) || first.line - second.line);
  return { scannedFiles, findings, ...(skippedFiles.size && { skippedFiles: [...skippedFiles.values()] }) };
}

export { hasInfrastructureFiles, isNamedConfigFile, kubernetesScanFilter, scanDockerfiles, scanProjectFiles };
