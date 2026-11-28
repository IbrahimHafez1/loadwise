import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const libraryFolder = path.join(import.meta.dirname, '..', '..', '..', 'lib', 'performance');
const adapterText = fs.readFileSync(path.join(libraryFolder, 'engine', 'native-checker.js'), 'utf8');

test('every type checker method a rule calls exists on the native checker adapter', () => {
  const missing = new Set();
  const earlierSubfolders = [
    'contracts',
    'db',
    'migrations',
    'models',
    'schema',
    'site-fixes',
    'sql',
    'types',
    'vendor',
  ];
  const fileNames = fs
    .readdirSync(libraryFolder, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.js') && !earlierSubfolders.includes(name.split(path.sep)[0]));
  for (const fileName of fileNames) {
    const text = fs.readFileSync(path.join(libraryFolder, fileName), 'utf8');
    for (const [, method] of text.matchAll(/\bchecker\.(\w+)\(/g)) {
      if (!adapterText.includes(method)) missing.add(`${fileName}: ${method}`);
    }
  }
  assert.deepEqual([...missing], []);
});
