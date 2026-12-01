// Which files of a workspace folder feed the checkers, and so which changes trigger a rescan.
import fs from 'node:fs/promises';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { dismissalsPath } from './dismissals.js';
import { isNamedConfigFile } from '../security/files/index.js';

/** What a changed file means for the folder's scans. */
export type FileChangeKind = 'source' | 'config' | 'dismissals' | 'ignored';

const sourceSuffixes = new Set(
  'js jsx ts tsx mjs mts cjs cts py go java cs rs rb php kt kts c h cc cpp cxx hpp hh hxx'.split(' '),
);
const polyglotSuffixes = new Set(['py', 'go', 'java', 'cs', 'rs']);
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
  /\.sql$/,
];

/** The globs the server asks the editor to watch. */
const watchedGlobs = [
  '**/*.{' + [...sourceSuffixes, ...markupSuffixes].join(',') + '}',
  '**/schema.prisma',
  '**/*.sql',
  '**/migrations/**',
  '**/package.json',
  '**/tsconfig*.json',
  '**/jsconfig*.json',
  '**/loadwise.config.json',
  // The files the security checker reads without a source config: env files, Dockerfiles and Compose files.
  '**/.env*',
  '**/*{Dockerfile,dockerfile}*',
  '**/*compose*.{yml,yaml}',
  '**/' + dismissalsPath.split(path.sep).join('/'),
];

function suffixOf(filename: string): string {
  return path.extname(filename).slice(1).toLowerCase();
}

function samePathSpelling(left: string, right: string): boolean {
  if (left === right) return true;
  if (left.toLowerCase() !== right.toLowerCase()) return false;
  try {
    // Both spellings listed in one directory are separate entries (an alias symlink), not one folded name.
    const directory = path.dirname(left);
    if (directory === path.dirname(right)) {
      const listed = readdirSync(directory);
      if (listed.includes(path.basename(left)) && listed.includes(path.basename(right))) return false;
    }
    const first = statSync(left, { bigint: true });
    const second = statSync(right, { bigint: true });
    return first.ino !== 0n && first.ino === second.ino && first.dev === second.dev;
  } catch {
    return false;
  }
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
  if (relative === dismissalsPath) return 'dismissals';
  if (project.trim()) {
    const configured = path.resolve(root, project.trim());
    if (samePathSpelling(configured, filename)) return 'config';
    if (deleted && configured.toLowerCase() === filename.toLowerCase() && !existsSync(configured)) return 'config';
  }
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
  if (sourceSuffixes.has(suffix) || markupSuffixes.has(suffix)) return 'source';
  return isNamedConfigFile(filename) ? 'source' : 'ignored';
}

// Breadth first, so a match near the root ends the walk early.
async function hasFileWithSuffix(root: string, suffixes: ReadonlySet<string>): Promise<boolean> {
  const pending = [root];
  for (let index = 0; index < pending.length; index++) {
    let entries;
    try {
      entries = await fs.readdir(pending[index], { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isFile() && suffixes.has(suffixOf(entry.name))) return true;
      if (entry.isDirectory() && !ignoredFolders.has(entry.name)) pending.push(path.join(pending[index], entry.name));
    }
  }
  return false;
}

export { classifyChange, hasFileWithSuffix, markupSuffixes, polyglotSuffixes, sourceSuffixes, watchedGlobs };
