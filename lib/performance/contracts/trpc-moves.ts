import { trpcExportNames, trpcRouterSignatures } from './trpc.js';
import type { ContractSide, ModuleReader } from '../types/contract-findings.js';

type ReadSource = (side: ContractSide, file: string) => string | null;
type RouterExport = { file: string; name: string };

function removedTrpcExports(deleted: readonly string[], read: ReadSource, readModule: ModuleReader) {
  const removed = new Map<string, RouterExport | null>();
  for (const file of deleted) {
    const text = read('old', file);
    if (!text?.includes('export')) continue;
    for (const [name, signature] of trpcRouterSignatures(text, file, 'old', readModule)) {
      const identity = JSON.stringify([name, signature]);
      removed.set(identity, removed.has(identity) ? null : { file, name });
    }
  }
  return removed;
}

export function movedTrpcExports(
  deleted: readonly string[],
  changed: readonly string[],
  baseline: ReadonlySet<string>,
  read: ReadSource,
  readModule: ModuleReader,
) {
  const removed = removedTrpcExports(deleted, read, readModule);
  const moved = new Map<string, Set<string>>();
  if (!removed.size) return moved;

  // Only newly introduced exports and unique destinations can prove a move.
  const destinations = new Map<string, number>();
  for (const file of changed) {
    const text = read('new', file);
    if (!text?.includes('export')) continue;
    const oldText = baseline.has(file) ? read('old', file) : '';
    const oldExports = oldText === null ? undefined : trpcExportNames(oldText, file);
    if (!oldExports) continue;
    for (const [name, signature] of trpcRouterSignatures(text, file, 'new', readModule)) {
      if (oldExports.has(name)) continue;
      const identity = JSON.stringify([name, signature]);
      if (removed.get(identity)) destinations.set(identity, (destinations.get(identity) ?? 0) + 1);
    }
  }
  for (const [identity, prior] of removed) {
    if (!prior || destinations.get(identity) !== 1) continue;
    const exports = moved.get(prior.file) ?? new Set<string>();
    exports.add(prior.name);
    moved.set(prior.file, exports);
  }
  return moved;
}
