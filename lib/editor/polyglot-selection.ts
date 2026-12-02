import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { errorCode } from '../shared/system/error-code.js';
import { configFileName } from '../shared/config.js';

const runGit = promisify(execFile);
const ignoreNames = ['.gitignore', '.ignore'];
const polyglotFiles = /\.(?:py|go|java|cs|rs|rb|php|kt|kts)$/i;
const excludedDirectories = new Set(
  '.git node_modules dist build coverage .next .nuxt .venv venv __pycache__ .cache .turbo target vendor .worktrees'.split(
    ' ',
  ),
);
const maxDirectories = 2048;
const maxPolicyBytes = 256 * 1024;

async function gitSelectionFiles(root: string, repository: string, signal: AbortSignal): Promise<string[]> {
  const options = { cwd: root, signal, windowsHide: true, encoding: 'utf8' as const };
  const common = await runGit('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], options);
  const infoExclude = path.join(common.stdout.replace(/\r?\n$/, ''), 'info', 'exclude');
  const home = os.homedir();
  const xdg = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  try {
    const configured = await runGit('git', ['config', '--null', '--path', '--get', 'core.excludesFile'], options);
    const filename = configured.stdout.replace(/\0$/, '');
    return filename ? [infoExclude, path.resolve(root, filename), path.resolve(repository, filename)] : [infoExclude];
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 1)) throw error;
    return [infoExclude, path.join(xdg, 'git', 'ignore')];
  }
}

async function policyContents(filename: string, signal: AbortSignal): Promise<string | null> {
  let file;
  try {
    file = await fs.open(filename, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null;
    throw error;
  }
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > maxPolicyBytes) throw new Error('Unverifiable polyglot policy');
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      signal.throwIfAborted();
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) throw new Error('Polyglot policy changed while reading');
    return bytes.subarray(0, offset).toString('base64');
  } finally {
    await file.close();
  }
}

async function parentSelectionFiles(root: string, signal: AbortSignal): Promise<Set<string>> {
  const files = new Set([path.join(root, configFileName)]);
  let repository: string | undefined;
  for (let directory = root; ; directory = path.dirname(directory)) {
    signal.throwIfAborted();
    for (const name of ignoreNames) files.add(path.join(directory, name));
    if (!repository) {
      const metadata = await fs.lstat(path.join(directory, '.git')).catch((error: unknown) => {
        if (errorCode(error) !== 'ENOENT') throw error;
      });
      if (metadata) repository = directory;
    }
    if (path.dirname(directory) === directory) break;
  }
  if (repository) for (const filename of await gitSelectionFiles(root, repository, signal)) files.add(filename);
  return files;
}

async function collectSelection(root: string, policy: Set<string>, signal: AbortSignal): Promise<string[]> {
  const pending = [root];
  const sources: string[] = [];
  for (const directory of pending) {
    signal.throwIfAborted();
    if (pending.length > maxDirectories) throw new Error('Polyglot input discovery is too large to validate');
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const filename = path.join(directory, entry.name);
      const lower = entry.name.toLowerCase();
      if (ignoreNames.includes(lower)) policy.add(filename);
      if (lower === '.git' && directory !== root) throw new Error('Nested Git ignore scope is unverifiable');
      if (excludedDirectories.has(entry.name)) continue;
      if (entry.isDirectory()) pending.push(filename);
      else if (polyglotFiles.test(entry.name)) sources.push(filename);
    }
  }
  return sources;
}

// Editing an existing JS/TS file says nothing about ignore inputs that never produced a watcher event.
// Validate selection before reuse. If probing fails, the regular scanner remains authoritative.
export async function polyglotSelectionStamp(root: string, signal: AbortSignal): Promise<string | undefined> {
  try {
    const policy = await parentSelectionFiles(root, signal);
    const sources = await collectSelection(root, policy, signal);
    const hash = createHash('sha256').update(JSON.stringify(sources.sort()));
    for (const filename of [...policy].sort()) {
      hash.update(JSON.stringify([filename, await policyContents(filename, signal)]));
    }
    return hash.digest('hex');
  } catch {
    return undefined;
  }
}
