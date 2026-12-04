import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { temporarySibling } from '../../../lib/shared/system/atomic-write.js';

test('temporarySibling names a unique hidden .tmp file in the same directory', () => {
  const target = path.join('repo', 'src', 'report.json');
  const first = temporarySibling(target);
  assert.equal(path.dirname(first), path.dirname(target));
  assert.match(path.basename(first), /^\.report\.json\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.tmp$/);
  assert.notEqual(temporarySibling(target), first);
});
