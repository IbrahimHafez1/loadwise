import fs from 'node:fs';
import path from 'node:path';
import { parseJsonFile } from '../shared/system/read-json.js';

const maxManifestBytes = 1 << 20;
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

// The scanned file is the evidence, so the result depends only on the files being scanned, not on Git state.
function readManifest(filename: string): unknown {
  if (path.basename(filename) !== 'package.json') return;
  try {
    const metadata = fs.statSync(filename);
    if (!metadata.isFile() || metadata.size > maxManifestBytes) return;
    return parseJsonFile(filename);
  } catch {
    // A missing, unreadable or invalid manifest provides no evidence about the runtime shape.
  }
}

function createManifestReader() {
  const manifests = inventory ?? new Map<string, unknown>();
  return (filename: string): unknown => {
    if (!manifests.has(filename)) manifests.set(filename, readManifest(filename));
    return manifests.get(filename);
  };
}

export { createManifestReader, withManifestInventory };
