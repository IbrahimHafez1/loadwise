import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { defaultCacheDirectory } from '../../../lib/security/deps/osv.js';
import { tempDirectory } from '../temp-project.js';

test('an empty cache environment variable uses the user cache directory', (context) => {
  const directory = tempDirectory(context, 'loadwise-cache-root-');
  const cacheVariable = process.platform === 'win32' ? 'LOCALAPPDATA' : 'XDG_CACHE_HOME';
  const previous = process.env[cacheVariable];
  const previousDirectory = process.cwd();
  try {
    process.chdir(directory);
    delete process.env[cacheVariable];
    const cacheFolder =
      process.platform === 'win32'
        ? ['AppData', 'Local']
        : process.platform === 'darwin'
          ? ['Library', 'Caches']
          : ['.cache'];
    const fallback = path.join(os.homedir(), ...cacheFolder, 'loadwise');
    assert.equal(defaultCacheDirectory(), fallback);

    process.env[cacheVariable] = '';
    assert.equal(defaultCacheDirectory(), fallback);

    const override = path.join(directory, 'configured');
    process.env[cacheVariable] = override;
    assert.equal(defaultCacheDirectory(), process.platform === 'darwin' ? fallback : path.join(override, 'loadwise'));
    assert.deepEqual(fs.readdirSync(directory), []);
  } finally {
    process.chdir(previousDirectory);
    if (previous === undefined) delete process.env[cacheVariable];
    else process.env[cacheVariable] = previous;
  }
});
