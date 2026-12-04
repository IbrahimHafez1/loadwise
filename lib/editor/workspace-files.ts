// Which files of a workspace folder feed the checkers, and so which changes trigger a rescan.
import fs from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { jinjaHtmlFile } from '../accessibility/jinja-template.js';
import { dismissalsPath } from './dismissals.js';
import { samePathSpelling } from './workspace-paths.js';
import { isNamedConfigFile } from '../security/files/index.js';
import { toPosixPath } from '../shared/system/posix-path.js';

/** What a changed file means for the folder's scans. */
type FileChangeKind = 'source' | 'config' | 'dismissals' | 'ignored';

const sourceSuffixes = new Set(
  'js jsx ts tsx mjs mts cjs cts py go java cs rs rb php kt kts c h cc cpp cxx hpp hh hxx'.split(' '),
);
const polyglotSuffixes = new Set(['py', 'go', 'java', 'cs', 'rs']);
const kotlinSuffixes = new Set(['kt', 'kts']);
// Templates outside the TypeScript program, which the accessibility checker reads on its own.
const markupSuffixes = new Set(['html', 'htm', 'vue', 'svelte']);
const ignoredFolders = new Set(
  '.git node_modules dist build coverage .next .nuxt .venv venv __pycache__ target vendor'.split(' '),
);
// Inputs besides source files that change findings. A change restarts the incremental watcher as
// well.
const configPatterns = [
  /^schema\.prisma$/,
  /^package\.json$/,
  /^tsconfig.*\.json$/,
  /^jsconfig.*\.json$/,
  /^loadwise\.config\.json$/,
  /\.loadwise-rules\.json$/i,
  /^\.(?:gitignore|ignore)$/,
  /\.sql$/,
];

/** The globs the server asks the editor to watch. */
const watchedGlobs = [
  '**/*.{' + [...sourceSuffixes, ...markupSuffixes].join(',') + '}',
  '**/schema.prisma',
  '**/*.{html,htm}.{jinja,jinja2,j2}',
  '**/*.sql',
  '**/migrations/**',
  '**/package.json',
  '**/tsconfig*.json',
  '**/jsconfig*.json',
  '**/loadwise.config.json',
  '**/*.loadwise-rules.json',
  '**/{.gitignore,.ignore}',
  // The files the security checker reads without a source config: env files, Dockerfiles and Compose files.
  '**/.env*',
  '**/*{Dockerfile,dockerfile}*',
  '**/*compose*.{yml,yaml}',
  '**/' + toPosixPath(dismissalsPath),
];

function suffixOf(filename: string): string {
  return path.extname(filename).slice(1).toLowerCase();
}

// An entry inside the directory with letters in its name shows whether lookups there fold case. A
// case-sensitive directory can sit inside a case-insensitive parent, so the parent proves nothing.
function foldsCase(directory: string): boolean {
  let names: string[];
  try {
    names = readdirSync(directory);
  } catch {
    return false;
  }
  const listed = new Set(names);
  for (const base of names) {
    const swapped = base === base.toLowerCase() ? base.toUpperCase() : base.toLowerCase();
    // Both spellings listed means two separate entries (an alias symlink), not one folded name.
    if (swapped !== base && !listed.has(swapped))
      return samePathSpelling(path.join(directory, base), path.join(directory, swapped));
  }
  return false;
}

function matchesPathName(parent: string, name: string, matches: (name: string) => boolean): boolean {
  if (matches(name)) return true;
  const lower = name.toLowerCase();
  return name !== lower && matches(lower) && samePathSpelling(path.join(parent, name), path.join(parent, lower));
}

function configName(name: string): boolean {
  return configPatterns.some((pattern) => pattern.test(name));
}

// `project` is the folder's loadwise.project setting, which can name a config of any file name.
function classifyChange(root: string, filename: string, project = '', deleted = false): FileChangeKind {
  const relative = path.relative(root, filename);
  const isDismissalsSpelling = relative.toLowerCase() === dismissalsPath;
  const store = path.join(root, dismissalsPath);
  if (isDismissalsSpelling && samePathSpelling(store, filename)) return 'dismissals';
  if (project.trim()) {
    const configured = path.resolve(root, project.trim());
    if (samePathSpelling(configured, filename)) return 'config';
    if (deleted && configured.toLowerCase() === filename.toLowerCase() && !existsSync(configured)) return 'config';
  }
  // After deletion neither spelling exists to compare. Reloading the absent store clears stale decisions.
  if (isDismissalsSpelling && !existsSync(filename) && !existsSync(store)) return 'dismissals';
  const segments = relative.split(path.sep);
  let parent = root;
  let migration = false;
  for (const segment of segments.slice(0, -1)) {
    if (matchesPathName(parent, segment, (name) => ignoredFolders.has(name))) return 'ignored';
    migration ||= matchesPathName(parent, segment, (name) => name === 'migrations');
    parent = path.join(parent, segment);
  }
  const name = path.basename(filename);
  if (matchesPathName(parent, name, configName) || migration) return 'config';
  // A removed file can no longer establish its identity. On a case-folding filesystem a missing
  // lower-case config is the same path; a surviving one is distinct.
  if (
    deleted &&
    configName(name.toLowerCase()) &&
    foldsCase(parent) &&
    !existsSync(path.join(parent, name.toLowerCase()))
  ) {
    return 'config';
  }
  const suffix = suffixOf(filename);
  if (sourceSuffixes.has(suffix) || markupSuffixes.has(suffix) || jinjaHtmlFile.test(name)) return 'source';
  return isNamedConfigFile(filename) ? 'source' : 'ignored';
}

/** Which source groups have inputs under a workspace root. */
interface FolderInputs {
  hasSource: boolean;
  hasPolyglot: boolean;
  hasReliabilityPolyglot: boolean;
  hasMarkup: boolean;
}

// Breadth first, so we can stop when each source group has a match.
async function probeWorkspaceFiles(root: string, includeKotlin: boolean, signal: AbortSignal): Promise<FolderInputs> {
  const inputs: FolderInputs = {
    hasSource: false,
    hasPolyglot: false,
    hasReliabilityPolyglot: false,
    hasMarkup: false,
  };
  const pending = [root];
  for (let index = 0; index < pending.length; index++) {
    signal.throwIfAborted();
    let entries;
    try {
      entries = await fs.readdir(pending[index], { withFileTypes: true });
    } catch {
      continue;
    }
    signal.throwIfAborted();
    for (const entry of entries) {
      if (entry.isDirectory() && !ignoredFolders.has(entry.name)) pending.push(path.join(pending[index], entry.name));
      if (!entry.isFile()) continue;
      const suffix = suffixOf(entry.name);
      inputs.hasSource ||= sourceSuffixes.has(suffix);
      inputs.hasPolyglot ||= polyglotSuffixes.has(suffix);
      inputs.hasReliabilityPolyglot ||= inputs.hasPolyglot || (includeKotlin && kotlinSuffixes.has(suffix));
      inputs.hasMarkup ||= markupSuffixes.has(suffix);
      if (inputs.hasSource && inputs.hasPolyglot && inputs.hasMarkup) return inputs;
    }
  }
  signal.throwIfAborted();
  return inputs;
}

export { classifyChange, probeWorkspaceFiles, markupSuffixes, sourceSuffixes, watchedGlobs };
export type { FolderInputs };
