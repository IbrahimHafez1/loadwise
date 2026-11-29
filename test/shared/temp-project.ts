import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** The part of a test context the helpers need: a hook that runs once the test ends. */
export interface CleanupContext {
  after(cleanup: () => void): void;
}

export type ProjectFiles = Readonly<Record<string, string>>;

export interface TempProjectOptions {
  /** Writes a `package.json` boundary, unless `files` has one, so manifest lookups stop at the project. */
  isolate?: boolean;
  prefix?: string;
}

export const boundaryManifest = '{ "private": true }\n';

/** The folder that holds every test project. */
export function temporaryRoot(): string {
  const base = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Temp', 'AI-Work') : os.tmpdir();
  fs.mkdirSync(base, { recursive: true });
  return base;
}

/** A fresh folder holding `files`, removed when the test ends. */
export function tempProject(
  context: CleanupContext,
  files: ProjectFiles = {},
  { isolate = true, prefix = 'loadwise-test-' }: TempProjectOptions = {},
): string {
  const directory = fs.mkdtempSync(path.join(temporaryRoot(), prefix));
  // Windows can hold a handle briefly after a child process exits, so removal retries before failing.
  context.after(() => fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const contents = isolate && !('package.json' in files) ? { 'package.json': boundaryManifest, ...files } : files;
  for (const [name, text] of Object.entries(contents)) {
    const target = path.join(directory, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }
  return directory;
}

/** A fresh empty folder, without a `package.json` boundary, removed when the test ends. */
export function tempDirectory(context: CleanupContext, prefix?: string): string {
  return tempProject(context, {}, { isolate: false, prefix });
}
