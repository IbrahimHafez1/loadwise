import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const maxManifestBytes = 1 << 20;
const gitTimeout = 1000;
let inventory: Map<string, unknown> | undefined;

// Each synchronous scan gets its own view, including watch refreshes that reuse a compiler program.
function withManifestInventory<Result>(scan: () => Result): Result {
  if (inventory) return scan();
  inventory = new Map();
  try {
    return scan();
  } finally {
    inventory = undefined;
  }
}

function repositoryRoot(filename: string): string | undefined {
  for (let directory = path.dirname(filename); ; directory = path.dirname(directory)) {
    if (fs.existsSync(path.join(directory, '.git'))) return directory;
    if (directory === path.dirname(directory)) return;
  }
}

function readCommittedManifest(filename: string, root: string): unknown {
  if (path.basename(filename) !== 'package.json') return;
  const relative = path.relative(root, filename);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return;
  try {
    const actualRoot = fs.realpathSync(root);
    const actualFile = fs.realpathSync(filename);
    if (path.relative(path.join(actualRoot, relative), actualFile)) return;
    const metadata = fs.lstatSync(actualFile);
    if (!metadata.isFile() || metadata.size > maxManifestBytes) return;
    const committed = spawnSync('git', ['cat-file', 'blob', `HEAD:${relative.split(path.sep).join('/')}`], {
      cwd: root,
      timeout: gitTimeout,
      maxBuffer: maxManifestBytes,
      windowsHide: true,
    });
    if (committed.status === 0 && committed.stdout.equals(fs.readFileSync(actualFile))) {
      const manifest: unknown = JSON.parse(committed.stdout.toString('utf8'));
      return manifest;
    }
  } catch {
    // An unreadable or invalid manifest provides no evidence about the runtime shape.
  }
}

function createManifestReader(sourceFilename: string) {
  let root: string | undefined;
  let resolvedRoot = false;
  const manifests = inventory ?? new Map<string, unknown>();
  return (filename: string): unknown => {
    if (!resolvedRoot) {
      root = repositoryRoot(sourceFilename);
      resolvedRoot = true;
    }
    if (!root) return;
    const key = root + '\0' + filename;
    if (!manifests.has(key)) manifests.set(key, readCommittedManifest(filename, root));
    return manifests.get(key);
  };
}

export { createManifestReader, withManifestInventory };
