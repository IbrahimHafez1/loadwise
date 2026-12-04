import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { tempDirectory } from '../temp-project.js';
import { parseJsonFile } from '../../../lib/shared/system/read-json.js';

function writeTemporary(context: TestContext, contents: string): string {
  const filename = path.join(tempDirectory(context, 'loadwise-read-json-'), 'file.json');
  fs.writeFileSync(filename, contents);
  return filename;
}

test('a JSON file parses with or without a UTF-8 byte order mark', (context) => {
  assert.deepEqual(parseJsonFile(writeTemporary(context, '{"private":true}')), { private: true });
  assert.deepEqual(parseJsonFile(writeTemporary(context, '\uFEFF{"private":true}')), { private: true });
});

test('read and parse errors pass through unchanged', (context) => {
  assert.throws(() => parseJsonFile(writeTemporary(context, '{')), SyntaxError);
  assert.throws(() => parseJsonFile(path.join(tempDirectory(context), 'missing.json')), { code: 'ENOENT' });
});
