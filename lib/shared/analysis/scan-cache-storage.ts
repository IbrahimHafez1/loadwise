import fs from 'node:fs';
import path from 'node:path';
import { writeResolvedFileAtomic } from '../system/atomic-write.js';
import { errorCode } from '../system/error-code.js';

const cacheFilename = /^[0-9a-f]{64}\.json$/;
const temporaryCacheFilename = /^\.[0-9a-f]{64}\.json\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.tmp$/;

function isGeneratedCacheFile(name: string): boolean {
  return cacheFilename.test(name) || temporaryCacheFilename.test(name);
}

function trustedCacheAncestors(directory: string): boolean {
  const uid = process.getuid?.();
  const customRoot = path.dirname(directory);
  for (let current = directory; ; current = path.dirname(current)) {
    const entry = fs.lstatSync(current, { throwIfNoEntry: false });
    if (entry) {
      const cacheOwned = current === directory || current === customRoot;
      // System-owned path aliases such as macOS /var are allowed above the selected root.
      if (!entry.isDirectory() && !(entry.isSymbolicLink() && uid !== undefined && entry.uid === 0 && !cacheOwned))
        return false;
      if (uid !== undefined && !entry.isSymbolicLink()) {
        if (entry.uid !== uid && (cacheOwned || entry.uid !== 0)) return false;
        // Sticky shared ancestors such as /tmp protect user-owned children against replacement.
        if (entry.mode & 0o022 && (cacheOwned || !(entry.mode & 0o1000))) return false;
        if (current === directory && entry.mode & 0o077) return false;
      }
    }
    if (path.dirname(current) === current) return true;
  }
}

function trustedCacheDirectory(requested: string, create = false): string | undefined {
  const directory = path.resolve(requested);
  try {
    if (!trustedCacheAncestors(directory)) return;
    // Resolve existing parents even before the first report has created its cache directory.
    const missing: string[] = [];
    let current = directory;
    while (!fs.lstatSync(current, { throwIfNoEntry: false })) {
      missing.unshift(path.basename(current));
      current = path.dirname(current);
    }
    let parent = fs.realpathSync.native(current);
    const canonical = path.join(parent, ...missing);
    if (canonical !== directory && !trustedCacheAncestors(canonical)) return;
    if (create) {
      for (const name of missing) {
        parent = path.join(parent, name);
        try {
          fs.mkdirSync(parent, { mode: 0o700 });
        } catch (error) {
          if (errorCode(error) !== 'EEXIST') return;
        }
        if (!fs.lstatSync(parent).isDirectory() || !trustedCacheAncestors(canonical)) return;
      }
    }
    return canonical;
  } catch {
    return;
  }
}

function trustedCacheEntry(entry: fs.Stats): boolean {
  const uid = process.getuid?.();
  return (
    entry.isFile() && entry.nlink === 1 && (uid === undefined || (entry.uid === uid && (entry.mode & 0o077) === 0))
  );
}

function readCacheEntry<Result>(filename: string, isValid: (value: unknown) => value is Result): Result | undefined {
  try {
    const entry = fs.lstatSync(filename, { throwIfNoEntry: false });
    if (!entry || !trustedCacheEntry(entry)) return;
    const { O_RDONLY, O_RDWR, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
    // Windows needs a writable handle to update the entry's timestamp.
    const access = process.platform === 'win32' ? O_RDWR : O_RDONLY;
    const descriptor = fs.openSync(filename, access | (O_NOFOLLOW ?? 0) | (O_NONBLOCK ?? 0));
    try {
      const opened = fs.fstatSync(descriptor);
      if (!trustedCacheEntry(opened) || opened.dev !== entry.dev || opened.ino !== entry.ino) return;
      const result: unknown = JSON.parse(fs.readFileSync(descriptor, 'utf8'));
      if (!isValid(result)) return;
      const now = new Date();
      fs.futimesSync(descriptor, now, now);
      return result;
    } finally {
      fs.closeSync(descriptor);
    }
  } catch {
    return;
  }
}

function writeCacheEntry(directory: string, name: string, report: unknown, maxEntries: number): void {
  try {
    // The cache directory may have changed while the checker ran.
    if (trustedCacheDirectory(directory, true) !== directory) return;
    const filename = path.join(directory, name);
    const entry = fs.lstatSync(filename, { throwIfNoEntry: false });
    if (entry && !trustedCacheEntry(entry)) return;
    writeResolvedFileAtomic(filename, JSON.stringify(report), 0o600);
    const entries = fs
      .readdirSync(directory)
      .filter((file) => cacheFilename.test(file))
      .flatMap((file) => {
        const target = path.join(directory, file);
        const stat = fs.lstatSync(target, { throwIfNoEntry: false });
        return stat && trustedCacheEntry(stat) ? [{ target, modified: stat.mtimeMs }] : [];
      })
      .sort((first, second) => second.modified - first.modified);
    for (const { target } of entries.slice(maxEntries)) fs.rmSync(target, { force: true });
  } catch {
    // A cache that cannot be written only costs speed.
  }
}

export { isGeneratedCacheFile, readCacheEntry, trustedCacheDirectory, writeCacheEntry };
