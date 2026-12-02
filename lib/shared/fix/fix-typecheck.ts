import path from 'node:path';
import * as ts from 'typescript';
import { isTempRoot, safeExists } from '../project-root.js';
import type { FileUpdate } from '../types/fix-run.js';

// Semantic error codes that indicate a fix broke identifier resolution, types, or async context.
const GATED_ERROR_CODES = new Set([2304, 2322, 2339, 2345, 2554, 1308]);
const TS_FILE_PATTERN = /\.[cm]?tsx?$/i;

function findTsConfig(directory: string): { path?: string; hitGitRoot: boolean } {
  let current = path.resolve(directory);
  for (;;) {
    if (isTempRoot(current)) return { hitGitRoot: false };
    const candidate = path.join(current, 'tsconfig.json');
    if (safeExists(candidate)) return { path: candidate, hitGitRoot: false };
    // Stop at the enclosing Git repository root so an unrelated parent tsconfig never claims an independent repo.
    if (safeExists(path.join(current, '.git'))) return { hitGitRoot: true };
    const parent = path.dirname(current);
    if (parent === current) return { hitGitRoot: false };
    current = parent;
  }
}

function diagnosticCounts(program: ts.Program, file: string): Map<string, number> {
  const counts = new Map<string, number>();
  const sourceFile = program.getSourceFile(file);
  if (!sourceFile) return counts;
  for (const diagnostic of program.getSemanticDiagnostics(sourceFile)) {
    if (!GATED_ERROR_CODES.has(diagnostic.code)) continue;
    const text = ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ');
    const key = `TS${diagnostic.code}: ${text}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

interface CachedProjectConfig {
  parsed: ts.ParsedCommandLine;
  baseHost: ts.CompilerHost;
  rootNames: string[];
  rootKeys: Set<string>;
  getCanonicalFileName: (fileName: string) => string;
  cachedFileExists: (key: string, fileName: string) => boolean;
  cachedDirectoryExists?: (directoryName: string) => boolean;
  cachedReadFile: (key: string, fileName: string) => string | undefined;
  cachedGetSourceFile: (
    key: string,
    fileName: string,
    languageVersion: ts.ScriptTarget | ts.CreateSourceFileOptions,
    onError?: (message: string) => void,
    shouldCreateNewSourceFile?: boolean,
  ) => ts.SourceFile | undefined;
}

interface TrialBaseline {
  originals: ReadonlyMap<string, string | undefined>;
  project: CachedProjectConfig;
  program: ts.Program;
}

function loadProjectConfig(tsconfigPath: string): CachedProjectConfig | undefined {
  const readFile = (filePath: string): string | undefined => ts.sys.readFile(filePath);
  const configFile = ts.readConfigFile(tsconfigPath, readFile);
  if (configFile.error) return undefined;
  const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, path.dirname(tsconfigPath));
  const baseHost = ts.createCompilerHost(parsed.options);
  const getCanonicalFileName = baseHost.getCanonicalFileName.bind(baseHost);
  const canonicalKey = (fileName: string) => getCanonicalFileName(path.resolve(fileName));

  const originalGetSourceFile = baseHost.getSourceFile.bind(baseHost);
  const originalFileExists = baseHost.fileExists.bind(baseHost);
  const originalDirectoryExists = baseHost.directoryExists?.bind(baseHost);
  const originalReadFile = baseHost.readFile.bind(baseHost);

  const fileExistsCache = new Map<string, boolean>();
  const directoryExistsCache = new Map<string, boolean>();
  const readFileCache = new Map<string, string | undefined>();
  const sourceFileCache = new Map<string, ts.SourceFile | undefined>();

  const rootNames = [...new Set(parsed.fileNames.map((name) => path.resolve(name)))];
  const rootKeys = new Set(rootNames.map((name) => getCanonicalFileName(name)));

  return {
    parsed,
    baseHost,
    rootNames,
    rootKeys,
    getCanonicalFileName,
    cachedFileExists(key: string, fileName: string) {
      const cached = fileExistsCache.get(key);
      if (cached !== undefined) return cached;
      const exists = originalFileExists(fileName);
      fileExistsCache.set(key, exists);
      return exists;
    },
    cachedDirectoryExists: originalDirectoryExists
      ? (directoryName: string) => {
          const key = canonicalKey(directoryName);
          const cached = directoryExistsCache.get(key);
          if (cached !== undefined) return cached;
          const exists = originalDirectoryExists(directoryName);
          directoryExistsCache.set(key, exists);
          return exists;
        }
      : undefined,
    cachedReadFile(key: string, fileName: string) {
      if (readFileCache.has(key)) return readFileCache.get(key);
      const content = originalReadFile(fileName);
      readFileCache.set(key, content);
      return content;
    },
    cachedGetSourceFile(key, fileName, languageVersion, onError, shouldCreateNew) {
      if (!shouldCreateNew && sourceFileCache.has(key)) return sourceFileCache.get(key);
      const loaded = originalGetSourceFile(fileName, languageVersion, onError, shouldCreateNew);
      sourceFileCache.set(key, loaded);
      return loaded;
    },
  };
}

function createVirtualProgram(
  project: CachedProjectConfig,
  overrides: ReadonlyMap<string, string | undefined>,
  oldProgram?: ts.Program,
): ts.Program | undefined {
  const canonicalKey = (fileName: string) => project.getCanonicalFileName(path.resolve(fileName));
  const normalizedOverrides = new Map<string, string | undefined>();
  const resolvedOverridePaths = new Map<string, string>();
  for (const [file, text] of overrides) {
    const resolved = path.resolve(file);
    const key = project.getCanonicalFileName(resolved);
    normalizedOverrides.set(key, text);
    resolvedOverridePaths.set(key, resolved);
  }

  const host: ts.CompilerHost = {
    ...project.baseHost,
    fileExists: (fileName: string) => {
      const key = canonicalKey(fileName);
      if (normalizedOverrides.has(key)) return normalizedOverrides.get(key) !== undefined;
      return project.cachedFileExists(key, fileName);
    },
    readFile: (fileName: string) => {
      const key = canonicalKey(fileName);
      if (normalizedOverrides.has(key)) return normalizedOverrides.get(key);
      return project.cachedReadFile(key, fileName);
    },
    getSourceFile: (fileName, languageVersion, onError, shouldCreateNew) => {
      const key = canonicalKey(fileName);
      if (normalizedOverrides.has(key)) {
        const content = normalizedOverrides.get(key);
        return content === undefined ? undefined : ts.createSourceFile(fileName, content, languageVersion, true);
      }
      return project.cachedGetSourceFile(key, fileName, languageVersion, onError, shouldCreateNew);
    },
  };
  if (project.cachedDirectoryExists) {
    host.directoryExists = project.cachedDirectoryExists;
  }

  const rootNames = new Set(project.rootNames);
  const rootKeys = new Set(project.rootKeys);
  for (const [key, text] of normalizedOverrides) {
    const file = resolvedOverridePaths.get(key);
    if (text !== undefined && file && TS_FILE_PATTERN.test(file) && !rootKeys.has(key)) {
      rootNames.add(file);
      rootKeys.add(key);
    }
  }
  return ts.createProgram([...rootNames], project.parsed.options, host, oldProgram);
}

function firstNewError(beforeProgram: ts.Program, afterProgram: ts.Program, file: string): string | undefined {
  const beforeCounts = diagnosticCounts(beforeProgram, file);
  const afterCounts = diagnosticCounts(afterProgram, file);
  for (const [key, count] of afterCounts) {
    if (count > (beforeCounts.get(key) ?? 0)) return key;
  }
  return undefined;
}

function trialBaseline(
  config: string,
  originals: ReadonlyMap<string, string | undefined>,
  cache?: Map<string, TrialBaseline>,
): TrialBaseline | undefined {
  const previous = cache?.get(config);
  if (
    previous?.originals.size === originals.size &&
    [...originals].every(([file, text]) => previous.originals.has(file) && previous.originals.get(file) === text)
  )
    return previous;
  const project = loadProjectConfig(config);
  if (!project) return;
  const program = createVirtualProgram(project, originals);
  if (!program) return;
  const baseline = { originals, project, program };
  cache?.set(config, baseline);
  return baseline;
}

/**
 * Layer-2 semantic type-check gate for TypeScript projects. Compares gated semantic diagnostics
 * (`TS2304`, `TS2322`, `TS2339`, `TS2345`, `TS2554`, `TS1308`) on modified files before vs. after
 * candidate fixes and returns refusal messages for any file with newly introduced errors.
 */
export function introducedTypeErrors(
  directory: string,
  originals: ReadonlyMap<string, string | undefined>,
  updates: ReadonlyMap<string, string>,
  describeRefusal?: (file: string, diagnostic: string) => string | undefined,
  baselinePrograms?: Map<string, TrialBaseline>,
): Map<string, string> {
  const refusals = new Map<string, string>();
  const tsFiles = [...updates.keys()].filter((file) => TS_FILE_PATTERN.test(file));
  if (!tsFiles.length) return refusals;

  const byTsConfig = new Map<string, string[]>();
  for (const file of tsFiles) {
    const fileConfig = findTsConfig(path.dirname(file));
    const tsconfigPath = fileConfig.path ?? (fileConfig.hitGitRoot ? undefined : findTsConfig(directory).path);
    if (!tsconfigPath) continue;
    const list = byTsConfig.get(tsconfigPath) ?? [];
    list.push(file);
    byTsConfig.set(tsconfigPath, list);
  }

  for (const [tsconfigPath, groupFiles] of byTsConfig) {
    const baseline = trialBaseline(tsconfigPath, originals, baselinePrograms);
    if (!baseline) continue;
    const { project, program: beforeProgram } = baseline;
    const afterProgram = createVirtualProgram(project, updates, beforeProgram);
    if (!afterProgram) continue;
    for (const file of groupFiles) {
      const diagnostic = firstNewError(beforeProgram, afterProgram, file);
      if (diagnostic) {
        refusals.set(
          file,
          describeRefusal?.(file, diagnostic) ??
            `${file}: the fix would introduce a type error (${diagnostic}), so the file was not changed`,
        );
      }
    }
  }
  return refusals;
}

// What the run already knows about files beyond the batch being checked.
export interface StagedHistory {
  virtualFiles: ReadonlyMap<string, string>;
  // Unchanged files to check even when nothing in the batch edits them.
  watchedFiles: ReadonlyMap<string, string>;
  // Scoped to a sequence of trials over the same preimages.
  baselinePrograms?: Map<string, TrialBaseline>;
}

export function checkStagedTypes(
  directory: string,
  { updates, refusals }: { updates: readonly FileUpdate[]; refusals: Map<string, string> },
  { virtualFiles, watchedFiles, baselinePrograms }: StagedHistory,
  ownFiles?: ReadonlySet<string>,
): string | undefined {
  // Compare with what earlier passes accepted, so an error they removed cannot return unnoticed.
  const originals = new Map<string, string | undefined>(virtualFiles);
  const candidates = new Map(virtualFiles);
  const currentFiles = new Set<string>();
  for (const [file, text] of watchedFiles) {
    if (!candidates.has(file)) candidates.set(file, text);
    if (!originals.has(file)) originals.set(file, text);
  }
  for (const { file, before, after } of updates) {
    if (!originals.has(file)) originals.set(file, before);
    candidates.set(file, after);
    currentFiles.add(file);
  }
  const errors = introducedTypeErrors(
    directory,
    originals,
    candidates,
    (file, diagnostic) =>
      (ownFiles ?? currentFiles).has(file) || watchedFiles.has(file)
        ? undefined
        : `${file}: these fixes would introduce a type error in an earlier staged edit (${diagnostic})`,
    baselinePrograms,
  );
  let earlierError: string | undefined;
  let sharedError: string | undefined;
  for (const [file, reason] of errors) {
    if (currentFiles.has(file)) refusals.set(file, reason);
    if (!currentFiles.has(file)) earlierError ??= reason;
    // An earlier pass also edited this file, so refusing every finding that touches it could blame the wrong one.
    else if (virtualFiles.has(file)) sharedError ??= reason;
  }
  return earlierError ?? sharedError;
}
