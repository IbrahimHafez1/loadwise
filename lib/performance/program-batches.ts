import path from 'node:path';
import ts from 'typescript';

// A config whose root files hold more source than this cannot be analysed as one program inside a
// 6 GB heap (n8n: 162 MB of source), so its roots are split into several programs.
const defaultBatchSourceBytes = 24 * 1024 * 1024;

// Internal tuning knob, like LOADWISE_TAINT_CALL_HOPS; tests lower it to force batching.
function batchSourceBytes(): number {
  const configured = Number(process.env.LOADWISE_BATCH_SOURCE_BYTES);
  return Number.isFinite(configured) && configured > 0 ? configured : defaultBatchSourceBytes;
}

interface BatchPlanInput {
  inputs: readonly string[];
  sizeOf(file: string): number;
  /** The nearest package.json directory of a file, so a package's files stay together. */
  packageOf(file: string): string;
  limit: number;
}

// Splits `inputs` into consecutive batches of at most `limit` bytes of source. Files are grouped by
// package directory (sorted), so cross-file facts inside a package mostly stay inside one batch;
// a package larger than the limit is cut along its sorted file order. A single input is never split
// from itself, and input under the limit stays one batch.
function planBatches({ inputs, sizeOf, packageOf, limit }: BatchPlanInput): string[][] {
  const sizes = new Map(inputs.map((file) => [file, sizeOf(file)]));
  let total = 0;
  for (const size of sizes.values()) total += size;
  if (total <= limit) return [[...inputs]];

  const byPackage = new Map<string, string[]>();
  for (const file of inputs) {
    const directory = packageOf(file);
    const group = byPackage.get(directory);
    if (group) group.push(file);
    else byPackage.set(directory, [file]);
  }
  const batches: string[][] = [];
  let current: string[] = [];
  let currentBytes = 0;
  const flush = () => {
    if (current.length) batches.push(current);
    current = [];
    currentBytes = 0;
  };
  const add = (file: string) => {
    const size = sizes.get(file) ?? 0;
    if (current.length && currentBytes + size > limit) flush();
    current.push(file);
    currentBytes += size;
  };
  const compare = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);
  for (const directory of [...byPackage.keys()].sort(compare)) {
    const group = byPackage.get(directory) ?? [];
    let groupBytes = 0;
    for (const file of group) groupBytes += sizes.get(file) ?? 0;
    // A package that fits whole starts a fresh batch rather than straddling two.
    if (groupBytes <= limit && currentBytes + groupBytes > limit) flush();
    for (const file of group.sort(compare)) add(file);
  }
  flush();
  return batches;
}

// Resolves each file's nearest package directory, remembering directories already seen.
function packageDirectoryFinder(fileExists: (filename: string) => boolean): (file: string) => string {
  const known = new Map<string, string>();
  const find = (directory: string): string => {
    const cached = known.get(directory);
    if (cached !== undefined) return cached;
    const parent = path.dirname(directory);
    const found = fileExists(path.join(directory, 'package.json')) || parent === directory ? directory : find(parent);
    known.set(directory, found);
    return found;
  };
  return (file) => find(path.dirname(path.resolve(file)));
}

// The roots of one batch's program: every root that is not an analysed input (declarations, files
// outside scope) plus this batch's inputs.
function batchRoots(roots: readonly string[], allInputs: ReadonlySet<string>, batch: ReadonlySet<string>): string[] {
  return roots.filter((file) => !allInputs.has(file) || batch.has(file));
}

function sourceBytes(file: string): number {
  return ts.sys.getFileSize?.(file) ?? 0;
}

export { batchRoots, batchSourceBytes, packageDirectoryFinder, planBatches, sourceBytes };
