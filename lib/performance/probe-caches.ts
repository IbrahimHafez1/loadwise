import path from 'node:path';
import ts from 'typescript';

export const canonicalFileName = ts.createCompilerHost({}).getCanonicalFileName;

// Limit filesystem probe reuse to a single one-shot run. Watch uses TypeScript's live host.
export function cachePathTest(test: (filename: string) => boolean) {
  const results = new Map<string, boolean>();
  return (filename: string): boolean => {
    let exists = results.get(filename);
    if (exists === undefined) {
      exists = test(filename);
      results.set(filename, exists);
    }
    return exists;
  };
}

// Up to this many characters of file text stay cached, so a very large monorepo cannot exhaust the
// heap through it.
export const maximumCachedCharacters = 64 * 1024 * 1024;

// Every config of a monorepo loads the shared packages again, so a one-shot run reads each file
// once. Files beyond the budget are read again on demand, which only costs time.
export function cacheFileText(
  read: (filename: string) => string | undefined,
  preRead?: ReadonlyMap<string, string | undefined>,
) {
  const texts = new Map<string, string | undefined>();
  let cachedCharacters = 0;
  return (filename: string): string | undefined => {
    if (texts.has(filename)) return texts.get(filename);
    if (preRead) {
      const canonical = canonicalFileName(path.resolve(filename));
      if (preRead.has(canonical)) {
        const preReadText = preRead.get(canonical);
        texts.set(filename, preReadText);
        return preReadText;
      }
    }
    const text = read(filename);
    if (text !== undefined && cachedCharacters + text.length > maximumCachedCharacters) return text;
    texts.set(filename, text);
    cachedCharacters += text?.length ?? 0;
    return text;
  };
}
