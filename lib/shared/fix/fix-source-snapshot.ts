import { createHash } from 'node:crypto';
import type { FixSourceSnapshot } from '../types.js';

const byteOrderMark = /^\uFEFF/;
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
): FixSourceSnapshot | undefined {
  if (typeof value !== 'object' || value === null || !('files' in value) || !('hash' in value)) return;
  const { files, hash } = value;
  if (!Array.isArray(files) || !files.length || typeof hash !== 'string' || !/^[\da-f]{64}$/.test(hash)) return;
  const resolved: string[] = [];
  for (const file of files) {
    if (typeof file !== 'string' || !file || file.includes('\0')) return;
    const filename = resolve(file);
    if (filename === undefined) return;
    resolved.push(filename);
  }
  return { files: resolved, hash };
}

function sourceSnapshotMatches(
  snapshot: FixSourceSnapshot | undefined,
  read: (file: string) => string | undefined,
): boolean {
  if (snapshot === undefined) return true;
  try {
    const resolved = resolveSourceSnapshot(snapshot, (file) => file);
    if (!resolved) return false;
    const { files, hash } = resolved;
    function* currentSources() {
      for (const file of files) yield read(file);
    }
    return sourceHash(currentSources()) === hash;
  } catch {
    return false;
  }
}

export { resolveSourceSnapshot, sourceHash, sourceSnapshotMatches, staleSourceSnapshot };
