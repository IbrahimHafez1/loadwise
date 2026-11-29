import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tempDirectory } from '../shared/temp-project.js';
import { diskCasedPath } from '../../lib/performance/polyglot.js';

test('diskCasedPath keeps the given name of a symlinked directory whose target differs only by case', async (context) => {
  const directory = tempDirectory(context, 'loadwise-disk-case-');
  fs.mkdirSync(path.join(directory, 'deps', 'SRC'), { recursive: true });
  fs.mkdirSync(path.join(directory, 'repo'));
  fs.writeFileSync(path.join(directory, 'deps', 'SRC', 'a.py'), '');
  try {
    fs.symlinkSync(path.join(directory, 'deps', 'SRC'), path.join(directory, 'repo', 'src'), 'dir');
  } catch {
    context.skip('symlinks are unavailable here');
    return;
  }
  const input = path.join(directory, 'repo', 'src', 'a.py');
  assert.equal((await diskCasedPath(input)).toLowerCase(), input.toLowerCase());
});
