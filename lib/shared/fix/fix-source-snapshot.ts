import { createHash } from 'node:crypto';
import { projectMembership } from './fix-project-membership.js';
import { isRecord } from '../system/is-record.js';
import type { Finding, FixSourceSnapshot } from '../types.js';

const byteOrderMark = /^\uFEFF/;
const sha256 = /^[\da-f]{64}$/;
const editorSnapshotFileLimit = 512;
const snapshotByteLimit = 8 * 1024 * 1024;
const staleSourceSnapshot = 'Project sources changed after the scan; rescan to review this fix';

function sourceHash(texts: Iterable<string | undefined>): string | undefined {
  const hash = createHash('sha256');
  for (const source of texts) {
    if (source === undefined) return;
    const text = source.replace(byteOrderMark, '');
    hash.update(String(text.length) + ':').update(text);
  }
  return hash.digest('hex');
}

function resolveSourceSnapshot(
  value: unknown,
  resolve: (file: string) => string | undefined,
  maxFiles = Infinity,
): FixSourceSnapshot | undefined {
  if (!isRecord(value)) return;
  const { files, hash, membership } = value;
  if (
    !Array.isArray(files) ||
    !files.length ||
    files.length > maxFiles ||
    typeof hash !== 'string' ||
    !sha256.test(hash)
  )
    return;
  const resolved: string[] = [];
  for (const file of files) {
    if (typeof file !== 'string' || !file || file.includes('\0')) return;
    const filename = resolve(file);
    if (filename === undefined) return;
    resolved.push(filename);
  }
  if (membership === undefined) return { files: resolved, hash };
  const project = resolveMembership(membership, resolve);
  if (project) return { files: resolved, hash, membership: project };
}

function resolveMembership(value: unknown, resolve: (file: string) => string | undefined) {
  if (!isRecord(value) || typeof value.root !== 'string' || !value.root || value.root.includes('\0')) return;
  if (typeof value.hash !== 'string' || !sha256.test(value.hash)) return;
  const root = resolve(value.root);
  if (root !== undefined) return { root, hash: value.hash };
}

function sourceSnapshotMatches(
  snapshot: FixSourceSnapshot | undefined,
  read: (file: string) => string | undefined,
  resolveRoot: (root: string) => string | undefined = (root) => root,
): boolean {
  if (snapshot === undefined) return true;
  try {
    const resolved = resolveSourceSnapshot(snapshot, (file) => file);
    if (!resolved) return false;
    const { files, hash, membership } = resolved;
    if (membership) {
      const root = resolveRoot(membership.root);
      if (root === undefined || projectMembership(root) !== membership.hash) return false;
    }
    function* currentSources() {
      for (const file of files) yield read(file);
    }
    return sourceHash(currentSources()) === hash;
  } catch {
    return false;
  }
}

function boundedSnapshotReader(read: (file: string, maximumBytes: number) => string | undefined) {
  let remaining = snapshotByteLimit;
  return (file: string): string | undefined => {
    const text = read(file, remaining);
    if (text === undefined || (remaining -= Buffer.byteLength(text)) < 0) return;
    return text;
  };
}

function compatibleSnapshotKey({ ruleId, fix }: Finding): string | undefined {
  // These specific edits replace only a thrown literal with a built-in Error construction,
  // or remove a proven `.only` modifier from a direct test-runner call.
  if ((ruleId === 'throw-non-error' || ruleId === 'focused-test-committed') && fix?.sourceSnapshot) {
    return JSON.stringify(fix.sourceSnapshot);
  }
}

export {
  compatibleSnapshotKey,
  boundedSnapshotReader,
  editorSnapshotFileLimit,
  resolveSourceSnapshot,
  sourceHash,
  sourceSnapshotMatches,
  staleSourceSnapshot,
};
