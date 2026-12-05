// Caches whole checker reports keyed by everything that can change them, so rescanning an unchanged project replays
// the stored output. Analysis crosses files, so a per-file cache would be unsafe; any input change misses.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as ts from 'typescript';
import { isGeneratedCacheFile, readCacheEntry, trustedCacheDirectory, writeCacheEntry } from './scan-cache-storage.js';
import { packageManifest, packagePath, packageRoot } from '../package-root.js';
import { defaultCacheDirectory } from '../../security/deps/osv.js';
import type { ChildRun } from '../types/checker-run.js';
import { declaredWorkspaceDirectories } from '../workspaces.js';
import { isPathInsideOrEqual } from '../system/path-inside.js';
import { runGit } from '../system/git.js';
import { configFileName, loadConfig } from '../config.js';
import { noteOnce } from '../reporting/coverage-notes.js';
import { parseMaintainabilityArguments } from '../../maintainability/cli/scan-arguments.js';
import { rulePackFingerprint } from '../reporting/rule-pack-fingerprint.js';
import { isFindingCount } from '../reporting/automatic-fix-signal.js';
import { normalizeSlashes, relativePosix, toPosixPath } from '../system/posix-path.js';

// Legacy bare reports must not share a filename with the owned record format.
const formatVersion = 4;
const defaultMaxEntries = 20;
const maximumMaxEntries = 1000;
const cacheEnvironment = new Set([
  'LOADWISE_NO_CACHE',
  'LOADWISE_SCAN_CACHE_DEBUG',
  'LOADWISE_SCAN_CACHE_ROOT',
  'LOADWISE_SCAN_CACHE_MAX_ENTRIES',
]);
const gitListBuffer = 1 << 28;
const cacheableCommands = new Set(['check', 'perf', 'rel', 'maint', 'sec', 'a11y']);
// Subcommands that read live state (databases, advisories) or write files.
const uncachedSubcommands = new Set(['deps', 'db', 'migrations', 'fix']);
// Flags that edit files, watch, depend on git history or the network, or write side files.
const uncachedFlags = new Set([
  '--fix',
  '--watch',
  '--staged',
  '--changed-since',
  '--write-baseline',
  '--online',
  '--review',
  // A full-project fingerprint would read outside the selected workspace scope.
  '--workspace',
]);
// No checker reads these, so they are listed by size alone instead of being read.
const binaryExtensions = new Set(
  '.png .jpg .jpeg .gif .webp .ico .bmp .pdf .zip .gz .tgz .7z .woff .woff2 .ttf .eot .otf .mp3 .mp4 .mov .webm .wasm'.split(
    ' ',
  ),
);

// Exit 2 covers invalid input, crashes and scans that skipped files; none of them is a finished
// report to replay.
const cacheableExitCodes = new Set([0, 1]);

const stats = { hits: 0, misses: 0, bypasses: 0 };
let toolFingerprint: string | undefined;
type ProjectConfigReader = (filename: string) => string | undefined;
type InputSnapshot = {
  fingerprint: string;
  workspaceInstallFingerprint(directory: string): string | undefined;
  readProjectConfig: ProjectConfigReader;
};
let launchFingerprints: Map<string, InputSnapshot | undefined> | undefined;

export function withSharedInputFingerprint<Result>(launch: () => Result): Result {
  const previous = launchFingerprints;
  launchFingerprints = new Map();
  try {
    return launch();
  } finally {
    // Only the synchronous launch shares a snapshot. Later checkers should observe newer edits.
    launchFingerprints = previous;
  }
}

function sha1(content: string | Buffer): string {
  return crypto.createHash('sha1').update(content).digest('hex');
}

// Editing loadwise itself must invalidate every entry; sizes and mtimes of its sources are enough
// for that.
function listSources(directory: string, includeYaml = false, files: string[] = []): string[] {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) listSources(absolute, includeYaml, files);
    else if (entry.name.endsWith('.js') || entry.name.endsWith('.cjs') || (includeYaml && entry.name.endsWith('.yml')))
      files.push(absolute);
  }
  return files;
}

function loadwiseFingerprint(): string {
  if (toolFingerprint) return toolFingerprint;
  const sources = [
    ...listSources(packagePath('dist/lib')),
    ...listSources(packagePath('dist/bin')),
    ...listSources(packagePath('dist/polyglot')),
    ...listSources(packagePath('polyglot'), true),
    ...listSources(packagePath('lib/performance/vendor')),
  ].sort();
  const hash = crypto.createHash('sha1').update(`${packageManifest.version}\n`);
  for (let index = 0; index < sources.length; index++) {
    const file = sources[index];
    const { size, mtimeMs } = fs.statSync(file);
    hash.update(`${index > 0 ? '\n' : ''}${path.relative(packageRoot, file)}\0${size}\0${mtimeMs}`);
  }
  toolFingerprint = hash.digest('hex');
  return toolFingerprint;
}

function isCacheable(args: readonly string[]): boolean {
  if (process.env.LOADWISE_NO_CACHE === '1') return false;
  if (!cacheableCommands.has(args[0])) return false;
  if (uncachedSubcommands.has(args[1])) return false;
  return !args.some((arg) => uncachedFlags.has(arg.split('=')[0]));
}

function git(directory: string, gitArgs: readonly string[], input?: string): string | undefined {
  const run = runGit(directory, gitArgs, { input, maxBuffer: gitListBuffer });
  return run.status === 0 ? run.stdout : undefined;
}

// node_modules is ignored by git, but installing or removing a package changes the types the
// checkers see. Package managers rewrite these files on every install, so their size and time stand
// in for the whole tree.
const installMarkers = [
  'node_modules',
  'node_modules/.package-lock.json',
  'node_modules/.yarn-state.yml',
  'node_modules/.modules.yaml',
  'node_modules/.pnpm/lock.yaml',
];

// Checkers read these from disk to select sources, so their contents count even when Git ignores them.
const projectConfigNames = ['tsconfig.json', 'jsconfig.json', 'pnpm-workspace.yaml', 'lerna.json'];
const loadwiseConfigNames = ['loadwise-baseline.json', 'loadwise.config.json'];
const projectInputs = /(?:^|\/)(?:package|[jt]sconfig)\.json$|\.[cm]?[jt]sx?$/i;

function addAncestorDirectories(directories: Set<string>, directory: string): void {
  for (let folder = directory; !directories.has(folder); folder = path.posix.dirname(folder)) {
    directories.add(folder);
  }
}

function projectConfigHash(absolute: string, readProjectConfig: ProjectConfigReader): string | undefined {
  try {
    const stat = fs.statSync(absolute, { throwIfNoEntry: false });
    if (stat?.isFile()) return fileHash(absolute, stat, false, readProjectConfig);
  } catch {
    // An indexed path can have a missing or replaced parent in the working tree.
  }
}

// Configless and workspace discovery check source ancestors on disk, including markers Git ignores.
function hashIgnoredProjectConfigs(
  hash: crypto.Hash,
  topLevel: string,
  relativeCwd: string,
  names: ReadonlySet<string>,
  readProjectConfig: ProjectConfigReader,
): void {
  const directories = new Set(['.']);
  addAncestorDirectories(directories, relativeCwd || '.');
  for (const name of names) {
    if (projectInputs.test(name)) addAncestorDirectories(directories, path.posix.dirname(name));
  }
  for (const directory of directories) {
    for (const configName of projectConfigNames) {
      const name = path.posix.join(directory, configName);
      if (names.has(name)) continue;
      const configHash = projectConfigHash(path.join(topLevel, name), readProjectConfig);
      if (configHash !== undefined) hash.update(`\0project-config\0${name}\0${configHash}`);
    }
  }
}

function hashInstallMarkers(topLevel: string, selectedDirectories: readonly string[]): string {
  const directories = new Set(['.']);
  for (const directory of selectedDirectories) {
    const relative = relativePosix(topLevel, directory);
    addAncestorDirectories(directories, relative || '.');
  }
  const hash = crypto.createHash('sha256');
  for (const directory of directories) {
    for (const marker of installMarkers) {
      const stat = fs.statSync(path.join(topLevel, directory, marker), { throwIfNoEntry: false });
      if (stat) hash.update(`\0${directory}\0${marker}\0${stat.size}\0${stat.mtimeMs}`);
    }
  }
  return hash.digest('hex');
}

// Declared workspace globs can select separate repositories omitted from the outer Git listing.
// Only fingerprint their installs once source coverage has been established for all selected packages.
function workspaceInstalls(topLevel: string, names: ReadonlySet<string>): InputSnapshot['workspaceInstallFingerprint'] {
  const checkedAncestors = new Set([path.normalize(topLevel)]);
  const fingerprints = new Map<string, string | undefined>();
  const coveredByRepository = (directory: string): boolean => {
    const canonical = fs.realpathSync.native(directory);
    const relative = path.relative(topLevel, canonical);
    if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) return false;
    const ancestors: string[] = [];
    for (let folder = canonical; !checkedAncestors.has(folder); folder = path.dirname(folder)) {
      if (!path.relative(topLevel, folder)) break;
      if (fs.lstatSync(path.join(folder, '.git'), { throwIfNoEntry: false })) return false;
      ancestors.push(folder);
    }
    for (const folder of ancestors) checkedAncestors.add(folder);
    return true;
  };
  return (directory) => {
    if (fingerprints.has(directory)) return fingerprints.get(directory);
    let fingerprint: string | undefined;
    try {
      const canonical = fs.realpathSync.native(directory);
      if (coveredByRepository(canonical)) {
        const workspaces = declaredWorkspaceDirectories(canonical);
        const covered = workspaces.every((workspace) => {
          const manifest = relativePosix(topLevel, path.join(workspace, 'package.json'));
          return names.has(manifest) && coveredByRepository(workspace);
        });
        if (covered) fingerprint = hashInstallMarkers(topLevel, [canonical, ...workspaces]);
      }
    } catch {
      // Let the checker run without caching if workspace or install coverage cannot be established.
    }
    fingerprints.set(directory, fingerprint);
    return fingerprint;
  };
}

function excludeGeneratedCacheFiles(topLevel: string, cacheDirectory: string, names: Set<string>): void {
  if (!isPathInsideOrEqual(topLevel, cacheDirectory)) return;
  const relativeCache = relativePosix(topLevel, cacheDirectory) || '.';
  const generated = [...names].filter(
    (name) => path.posix.dirname(name) === relativeCache && isGeneratedCacheFile(path.join(topLevel, name)),
  );
  if (!generated.length) return;
  const tracked = git(topLevel, ['--literal-pathspecs', 'ls-files', '-z', '--cached', '--', relativeCache]);
  if (tracked === undefined) return;
  const trackedNames = new Set(tracked.split('\0'));
  for (const name of generated) if (!trackedNames.has(name)) names.delete(name);
}

// Checkers may read ancestor configs and repository-level files, so the whole repository is the
// input set. Undefined outside git, where no cache is used.
function gitFileListing(topLevel: string): { names: Set<string>; tracked: Set<string> } | undefined {
  const listing = git(topLevel, ['ls-files', '-t', '-z', '--cached', '--others', '--exclude-standard']);
  if (listing === undefined) return undefined;
  // Security uses tracked files even when identical working-tree bytes also exist untracked.
  const tracked = new Set<string>();
  const paths: string[] = [];
  for (const entry of listing.split('\0')) {
    if (!entry) continue;
    if (entry[1] !== ' ') return undefined;
    const name = entry.slice(2);
    paths.push(name);
    if (entry[0] !== '?') tracked.add(name);
  }
  return { names: new Set(paths.sort()), tracked };
}

// Git already compares its index with the working tree by stat data (and by content when timestamps are racy),
// so an ordinary tracked file it reports as unmodified is identified by its blob id without reading it again.
// Configs resolved by TypeScript, special modes and entries with assume-unchanged or skip-worktree flags still
// take the full path, because Git is not authoritative for them.
const indexedBlobEntry = /^H (100644|100755) ([0-9a-f]{40,64}) 0\t(.+)$/s;

// A clean filter, ident or re-encoding can leave the blob id unchanged while the working-tree bytes differ,
// and a line-ending conversion makes the two differ by design. Those files must be hashed from disk.
const contentConvertingAttributes = ['filter', 'ident', 'working-tree-encoding'];
const lineEndingAttributes = ['text', 'eol', 'crlf'];

function convertedNames(topLevel: string, names: readonly string[]): Set<string> | undefined {
  const attributes = git(
    topLevel,
    ['--literal-pathspecs', 'check-attr', '-z', '--stdin', ...contentConvertingAttributes, ...lineEndingAttributes],
    names.map((name) => `${name} `).join(''),
  );
  if (attributes === undefined) return undefined;
  const converted = new Set<string>();
  let lineEndingsMayConvert = false;
  const fields = attributes.split(' ');
  for (let index = 0; index + 2 < fields.length; index += 3) {
    if (fields[index + 2] === 'unspecified') continue;
    if (contentConvertingAttributes.includes(fields[index + 1])) converted.add(fields[index]);
    else lineEndingsMayConvert = true;
  }
  // Line-ending conversion needs a text, eol or crlf attribute or core.autocrlf, all of which are metadata.
  // Only then is the per-file line-ending listing, which makes Git read every tracked file, worth running.
  // An unset key makes a plain --get exit 1, so --default keeps an unconfigured clone on the fast path.
  const autocrlf = git(topLevel, ['config', '--default', '', '--get', 'core.autocrlf']);
  if (autocrlf === undefined) return undefined;
  if (!lineEndingsMayConvert && autocrlf.trim() === '') return converted;
  const endings = git(topLevel, ['ls-files', '--eol', '-z', '--cached']);
  if (endings === undefined) return undefined;
  for (const entry of endings.split(' ')) {
    const match = /^i\/(\S*)\s+w\/(\S*)\s+attr\/[^\t]*\t(.+)$/s.exec(entry);
    // A -text file keeps equal classes even when only its CR or CRLF endings changed.
    if (match && (match[1] !== match[2] || match[1] === '-text')) converted.add(match[3]);
  }
  return converted;
}

function unmodifiedBlobIds(topLevel: string): Map<string, string> {
  const blobIds = new Map<string, string>();
  const indexed = git(topLevel, ['ls-files', '-s', '-v', '-z', '--cached']);
  const modified = git(topLevel, ['diff-files', '--name-only', '-z']);
  // Staging between the two reads would pair an old blob id with a clean check of newer contents.
  const indexedAfter = git(topLevel, ['ls-files', '-s', '-v', '-z', '--cached']);
  if (indexed === undefined || modified === undefined || indexedAfter !== indexed) return blobIds;
  const modifiedNames = new Set(modified.split('\0'));
  const candidates: { name: string; blobId: string }[] = [];
  for (const entry of indexed.split('\0')) {
    const match = indexedBlobEntry.exec(entry);
    if (!match || /^0+$/.test(match[2])) continue;
    const name = match[3];
    if (modifiedNames.has(name) || /^[jt]sconfig(?:\..+)?\.json$/i.test(path.posix.basename(name))) continue;
    candidates.push({ name, blobId: match[2] });
  }
  const converted = convertedNames(
    topLevel,
    candidates.map(({ name }) => name),
  );
  if (converted === undefined) return blobIds;
  for (const { name, blobId } of candidates) if (!converted.has(name)) blobIds.set(name, blobId);
  return blobIds;
}

function hashUnindexedDirectoryInputs(hash: crypto.Hash, directories: Iterable<string>): void {
  const unindexedConfigs = new Set<string>();
  for (const directory of directories) {
    for (const configName of loadwiseConfigNames) {
      const candidate = path.join(directory, configName);
      if (fs.statSync(candidate, { throwIfNoEntry: false })?.isFile()) unindexedConfigs.add(candidate);
    }
  }
  for (const filename of [...unindexedConfigs].sort()) {
    const entry = configFileEntry(filename);
    if (entry.unfingerprintable) return undefined;
    if (entry.entry) hash.update(`\0config\0${entry.entry}`);
  }
}

function inputFingerprint(cwd: string, cacheDirectory: string): InputSnapshot | undefined {
  const topLevel = git(cwd, ['rev-parse', '--show-toplevel'])?.trim();
  if (!topLevel) return undefined;
  const listing = gitFileListing(topLevel);
  if (!listing) return undefined;
  const { names, tracked } = listing;
  excludeGeneratedCacheFiles(topLevel, cacheDirectory, names);
  const hash = crypto.createHash('sha256').update(topLevel);
  // Match Git's canonical paths when cwd is a symlink or uses a Windows short name.
  let relativeCwd: string;
  try {
    relativeCwd = path.relative(topLevel, fs.realpathSync.native(cwd));
  } catch {
    return undefined;
  }
  const readProjectConfig = projectConfigReader();
  const blobIds = unmodifiedBlobIds(topLevel);
  for (const name of names) {
    const blobId = blobIds.get(name);
    const digest = blobId ? `blob:${blobId}` : fileHash(path.join(topLevel, name), undefined, false, readProjectConfig);
    // Git lists embedded repositories as a single path, while checkers can read files inside them.
    if (digest === undefined) return undefined;
    hash.update(`\0${name}\0${tracked.has(name) ? 'tracked' : 'untracked'}\0${digest}`);
  }
  hashIgnoredProjectConfigs(hash, topLevel, toPosixPath(relativeCwd), names, readProjectConfig);
  hashUnindexedDirectoryInputs(hash, new Set([topLevel, path.resolve(cwd)]));
  return {
    fingerprint: hash.digest('hex'),
    workspaceInstallFingerprint: workspaceInstalls(topLevel, names),
    readProjectConfig,
  };
}

const maxHashedFileBytes = 16 * 1024 * 1024;
const maxRememberedProjectConfigs = 128;
const maxRememberedConfigBytes = 1024 * 1024;

function projectConfigReader(): ProjectConfigReader {
  const contents = new Map<string, string>();
  let remaining = maxRememberedConfigBytes;
  return (filename) => {
    // TypeScript uses slash-separated drive paths even when Git and Node used backslashes.
    const key = process.platform === 'win32' && /^[a-z]:[\\/]/i.test(filename) ? normalizeSlashes(filename) : filename;
    const cached = contents.get(key);
    if (cached !== undefined) return cached;
    const text = ts.sys.readFile(filename);
    if (text !== undefined && contents.size < maxRememberedProjectConfigs) {
      const bytes = Buffer.byteLength(text);
      if (bytes <= remaining) {
        contents.set(key, text);
        remaining -= bytes;
      }
    }
    return text;
  };
}

// Use TypeScript's resolver for JSONC, arrays of bases and package-based inheritance. The
// repository snapshot covers source files already, so resolving configs must not glob the project.
function projectFingerprint(absolute: string, readProjectConfig: ProjectConfigReader): string {
  const hash = crypto.createHash('sha256');
  const readFile = (filename: string): string | undefined => {
    const text = readProjectConfig(filename);
    hash.update(JSON.stringify([filename, text ?? null]));
    return text;
  };
  const config = ts.readJsonConfigFile(absolute, readFile);
  ts.parseJsonSourceFileConfigFileContent(
    config,
    { ...ts.sys, readFile, readDirectory: () => [] },
    path.dirname(absolute),
    {},
    absolute,
  );
  return hash.digest('hex');
}

function fileHash(
  absolute: string,
  existingStat?: fs.Stats,
  namedConfig = false,
  readProjectConfig = ts.sys.readFile,
): string | undefined {
  try {
    const stat = existingStat ?? fs.lstatSync(absolute);
    if (
      (namedConfig || /^[jt]sconfig(?:\..+)?\.json$/i.test(path.basename(absolute))) &&
      (stat.isFile() || stat.isSymbolicLink())
    ) {
      return projectFingerprint(absolute, readProjectConfig);
    }
    if (stat.isSymbolicLink()) return `symlink:${sha1(fs.readlinkSync(absolute))}`;
    if (stat.isDirectory()) return undefined;
    if (!stat.isFile()) return `special:${stat.mode}`;
    if (binaryExtensions.has(path.extname(absolute).toLowerCase()) || stat.size > maxHashedFileBytes) {
      return `size:${stat.size}:${stat.mtimeMs}`;
    }
    return sha1(fs.readFileSync(absolute));
  } catch {
    // Deleted tracked files and unreadable entries still count as distinct states.
    return 'missing';
  }
}

type ConfigEntry = { entry?: string; unfingerprintable?: true };

function configFileEntry(candidate: string, loadwiseConfig = path.basename(candidate) === configFileName): ConfigEntry {
  let stat: fs.Stats | undefined;
  try {
    stat = fs.statSync(candidate, { throwIfNoEntry: false });
  } catch {
    // An inaccessible config cannot be fingerprinted, so bypass the cache.
    return { unfingerprintable: true };
  }
  if (!stat?.isFile()) return {};
  // Pass the statSync result (which follows symlinks) so symlinked configs hash target contents.
  let hash: string | undefined;
  if (loadwiseConfig) {
    try {
      hash = sha1(JSON.stringify(loadConfig({ directory: path.dirname(candidate), explicit: candidate })));
    } catch {
      return { unfingerprintable: true };
    }
  } else {
    hash = fileHash(candidate, stat);
  }
  if (!hash || hash === 'missing') return { unfingerprintable: true };
  return { entry: `${candidate} ${hash}` };
}

function directoryConfigFingerprint(directory: string, stopAt: string): string | undefined {
  const entries: string[] = [];
  let current = path.resolve(directory);
  const boundary = path.resolve(stopAt);
  while (true) {
    for (const configName of ['loadwise-baseline.json', 'loadwise.config.json']) {
      const result = configFileEntry(path.join(current, configName));
      if (result.unfingerprintable) return undefined;
      if (result.entry) entries.push(result.entry);
    }
    if (current === boundary) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return entries.join(' ');
}

// Returns the fingerprint entries for one argument, or undefined when the cache must be bypassed.
function namedArgumentEntries(
  args: readonly string[],
  index: number,
  cwd: string,
  directory: string,
  inputs: InputSnapshot,
): string[] | undefined {
  const arg = args[index];
  const candidate = arg.startsWith('-') && arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : arg;
  if (!candidate) return [''];
  const absolute = path.resolve(cwd, candidate);
  // The checker opens the named input and reads its target when it is a symlink.
  let stat: fs.Stats | undefined;
  try {
    stat = fs.statSync(absolute, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
  if (stat?.isDirectory()) {
    const install = inputs.workspaceInstallFingerprint(absolute);
    if (install === undefined) return undefined;
    const fingerprint = directoryConfigFingerprint(absolute, directory);
    return fingerprint === undefined ? undefined : [fingerprint, install];
  }
  const flag = candidate === arg ? args[index - 1] : arg.split('=')[0];
  const namedProject = flag === '-p' || flag === '--project';
  if (!stat?.isFile() && !(namedProject && stat?.isSymbolicLink())) return [''];
  const namedLoadwiseConfig = flag === '--loadwise-config' || (flag === '--config' && args[0] === 'check');
  const config = namedLoadwiseConfig ? configFileEntry(absolute, true) : undefined;
  if (config?.unfingerprintable) return undefined;
  const entries = [config?.entry ?? fileHash(absolute, stat, namedProject, inputs.readProjectConfig) ?? ''];
  // A selected subproject may read an ignored config or baseline beside its tsconfig.
  const projectDirectory = path.dirname(absolute);
  if (!stat?.isFile() || projectDirectory === directory) return entries;
  const fingerprint = directoryConfigFingerprint(projectDirectory, directory);
  return fingerprint === undefined ? undefined : [...entries, fingerprint];
}

function cacheKey(
  args: readonly string[],
  cwd: string,
  cacheDirectory: string,
): { key: string; packFingerprint: string | undefined } | undefined {
  const directory = path.resolve(cwd);
  let packFingerprint: string | undefined;
  if (args[0] === 'maint') {
    try {
      const { values, positionals } = parseMaintainabilityArguments(args.slice(1));
      const configured = values['loadwise-config'];
      const explicit = configured === undefined ? undefined : path.resolve(directory, configured);
      const project = path.resolve(directory, positionals[0] ?? '.');
      const rules = loadConfig({ directory: project, explicit })?.declarativeRules;
      packFingerprint = rulePackFingerprint(rules);
    } catch {
      // Let the checker report invalid config or missing packs. An old report must not hide them.
      return;
    }
  }
  const lookupKey = directory + '\0' + cacheDirectory;
  if (launchFingerprints && !launchFingerprints.has(lookupKey)) {
    launchFingerprints.set(lookupKey, inputFingerprint(directory, cacheDirectory));
  }
  const inputs = launchFingerprints ? launchFingerprints.get(lookupKey) : inputFingerprint(directory, cacheDirectory);
  if (!inputs) return undefined;
  const cwdInstall = inputs.workspaceInstallFingerprint(directory);
  if (cwdInstall === undefined) return undefined;
  const environment = Object.keys(process.env)
    .filter((name) => name.startsWith('LOADWISE_') && !cacheEnvironment.has(name))
    .sort()
    .map((name) => `${name}=${process.env[name]}`);
  // A config file named in the args may live outside the repository.
  const namedFiles: string[] = [];
  for (const index of args.keys()) {
    const entries = namedArgumentEntries(args, index, cwd, directory, inputs);
    if (!entries) return undefined;
    namedFiles.push(...entries);
  }
  const parts = [
    formatVersion,
    loadwiseFingerprint(),
    directory,
    args,
    namedFiles,
    packFingerprint,
    environment,
    inputs.fingerprint,
    cwdInstall,
  ];
  return { key: crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex'), packFingerprint };
}

function cacheDirectory() {
  const configured = process.env.LOADWISE_SCAN_CACHE_ROOT;
  return path.join(configured && path.isAbsolute(configured) ? configured : defaultCacheDirectory(), 'scan-results');
}

function maxCacheEntries(): number {
  const configured = process.env.LOADWISE_SCAN_CACHE_MAX_ENTRIES;
  if (!configured || !/^\d+$/.test(configured)) return defaultMaxEntries;
  const limit = Number(configured);
  return limit > 0 ? Math.min(limit, maximumMaxEntries) : defaultMaxEntries;
}

function cacheDiagnostic(action: 'hit' | 'miss' | 'bypass', command: string, unsafeDirectory = false): void {
  if (process.env.LOADWISE_SCAN_CACHE_DEBUG !== '1') return;
  const checker = cacheableCommands.has(command) ? command : 'checker';
  const hint = unsafeDirectory
    ? ' (untrusted or unavailable cache directory)'
    : action === 'bypass' && process.env.LOADWISE_NO_CACHE === '1'
      ? ' (LOADWISE_NO_CACHE=1)'
      : '';
  console.error(`Loadwise scan cache ${action} for ${checker} at ${JSON.stringify(cacheDirectory())}${hint}.`);
}

// Said once per process. Editor scans stay quiet, and a whole `check` launched in-process (the review MCP
// server) leaves the note to the check it spawns, which reports it with its other notes.
function noteUntrustedCache(command: string): ((folder: string) => void) | undefined {
  if (process.env.LOADWISE_EDITOR_SCAN === '1' || command === 'check') return;
  return (folder) =>
    noteOnce(
      'scan-cache-untrusted',
      `Note: the scan cache is off because ${JSON.stringify(folder)} is owned by another user or writable by group or others; remove that write access or set LOADWISE_SCAN_CACHE_ROOT to a private folder.`,
    );
}

function isStoredRun(value: unknown): value is ChildRun {
  return (
    typeof value === 'object' &&
    value !== null &&
    'code' in value &&
    typeof value.code === 'number' &&
    'stdout' in value &&
    typeof value.stdout === 'string' &&
    'stderr' in value &&
    typeof value.stderr === 'string' &&
    (!('hasAutomaticFixes' in value) || value.hasAutomaticFixes === true) &&
    (!('findingCount' in value) || isFindingCount(value.findingCount))
  );
}

function trackedCacheEntries(directory: string): ReadonlySet<string> | undefined {
  for (let ancestor = directory; ; ancestor = path.dirname(ancestor)) {
    if (process.env.GIT_DIR || fs.lstatSync(path.join(ancestor, '.git'), { throwIfNoEntry: false })) {
      const listing = git(directory, ['ls-files', '-z', '--cached', '--', '.']);
      // An unreadable index is not permission to replace or remove repository files.
      return listing === undefined ? undefined : new Set(listing.split('\0').filter(Boolean));
    }
    if (path.dirname(ancestor) === ancestor) return new Set();
  }
}

// Replays a stored { code, stdout, stderr } for identical inputs, otherwise runs and stores reports
// that completed.
async function cachedRun(
  args: readonly string[],
  cwd: string,
  run: (receiveFingerprint?: (fingerprint: string) => void) => Promise<ChildRun>,
): Promise<ChildRun> {
  const cacheable = isCacheable(args);
  const directory = cacheable ? trustedCacheDirectory(cacheDirectory(), false, noteUntrustedCache(args[0])) : undefined;
  const cache = directory && cacheKey(args, cwd, directory);
  if (!directory || !cache) {
    stats.bypasses++;
    cacheDiagnostic('bypass', args[0], cacheable && !directory);
    return run();
  }
  const name = `${cache.key}.json`;
  const stored = readCacheEntry(path.join(directory, name), isStoredRun);
  if (stored) {
    stats.hits++;
    cacheDiagnostic('hit', args[0]);
    return stored;
  }
  cacheDiagnostic('miss', args[0]);
  stats.misses++;
  // The child can load different pack contents after the parent builds the cache key.
  let usedPackFingerprint: string | undefined;
  const receiveFingerprint =
    cache.packFingerprint === undefined
      ? undefined
      : (fingerprint: string) => {
          usedPackFingerprint = fingerprint;
        };
  const result = await run(receiveFingerprint);
  if (cacheableExitCodes.has(result.code) && cache.packFingerprint === usedPackFingerprint)
    writeCacheEntry(directory, name, result, maxCacheEntries(), trackedCacheEntries);
  return result;
}

export { cachedRun, stats };
