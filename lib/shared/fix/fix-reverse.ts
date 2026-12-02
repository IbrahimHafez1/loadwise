import path from 'node:path';
import { realTarget } from '../system/real-target.js';
import { terminalSafe } from '../system/terminal-safe.js';
import { readReversalReceipt } from './fix-history.js';
import { renderFixPatch } from './fix-patch.js';
import { reverseTarget } from './fix-reversal-proof.js';
import { writeFixUpdates } from './project-file-access.js';

interface ReverseFixOptions {
  directory: string;
  runId: string;
  apply: boolean;
  json: boolean;
}

function runReverse({ directory, runId, apply, json }: ReverseFixOptions): number {
  const root = realTarget(directory);
  const updates = reverseTarget(root, readReversalReceipt(root, runId));
  const files = updates.map(({ file, after }) => ({
    file: path.relative(root, file).split(path.sep).join('/'),
    action: after === undefined ? 'remove' : 'restore',
  }));
  if (apply) writeFixUpdates(updates);
  const patch = apply ? undefined : renderFixPatch(updates, root).toString('utf8');
  if (json) console.log(JSON.stringify({ runId, dryRun: !apply, files, ...(patch !== undefined && { patch }) }));
  else if (apply) console.log(`Reversed fix run ${runId} in ${files.length} file(s).`);
  else {
    console.log(`Reversal preview for fix run ${runId}. Review the patch, then rerun with --apply to reverse it.\n`);
    if (patch) process.stdout.write(terminalSafe(patch));
  }
  return 0;
}

export { runReverse };
