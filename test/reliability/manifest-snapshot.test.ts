import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tempDirectory } from '../shared/temp-project.js';
import { createManifestReader } from '../../lib/reliability/manifest-snapshot.js';

test('a package.json saved with a byte order mark is read as its JSON value', (context) => {
  const filename = path.join(tempDirectory(context, 'loadwise-manifest-snapshot-'), 'package.json');
  fs.writeFileSync(filename, '\uFEFF{"type":"module"}');
  assert.deepEqual(createManifestReader()(filename), { type: 'module' });
});
