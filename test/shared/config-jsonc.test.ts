import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { loadConfig, parseConfigFile } from '../../lib/shared/config.js';
import { tempDirectory } from './temp-project.js';

test('explicit JSONC config preserves comment-like text in strings', (context) => {
  const directory = tempDirectory(context, 'loadwise-config-jsonc-');
  const config = {
    $schema: 'https://example.invalid/quoted"/*schema*/.json',
    checkers: ['maint'],
    rules: { 'large-module': 'warn' },
  };
  const filename = path.join(directory, 'loadwise.config.jsonc');
  const contents = [
    '/* Leading comment */ { ',
    '  "$schema": ' + JSON.stringify(config.$schema) + ', // Editor schema',
    '  /* A multiline comment can contain',
    '     { "checkers" */',
    '  "checkers": ["maint"],',
    '  "rules": { "large-module": "warn" }',
    '} /* trailing comment */',
  ].join('\r\n');
  fs.writeFileSync(filename, '\uFEFF' + contents);
  assert.equal(loadConfig({ directory }), undefined);
  assert.deepEqual(loadConfig({ directory, explicit: filename })?.config, config);

  const strictFilename = path.join(directory, 'loadwise.config.json');
  fs.writeFileSync(strictFilename, contents);
  assert.throws(() => loadConfig({ directory }), /Invalid JSON in /);
  assert.throws(() => loadConfig({ directory, explicit: strictFilename }), /Invalid JSON in /);
});

test('JSONC config keeps duplicate key and policy validation', () => {
  const text = String.raw`{ "rules": { "large-module": "warn", /* first */ "large\u002dmodule": "off" } }`;
  const secondKey = text.indexOf(String.raw`"large\u002dmodule"`) + 1;
  assert.throws(
    () => parseConfigFile('policy.jsonc', text),
    new RegExp('Duplicate config key at character ' + secondKey),
  );
  assert.throws(() => parseConfigFile('policy.jsonc', '{ "checkers": [/* typo */ "unknown"] }'), /unknown checker/);
});

test('JSONC config diagnoses syntax at its original location', () => {
  for (const [text, location] of [
    ['{\r\n  /* note */ "ignore": nope\r\n}', '2:24'],
    ['{\n  "checkers": ["maint",]\n}', '2:24'],
    ['{\n  /*/', '2:3'],
  ]) {
    assert.throws(
      () => parseConfigFile('policy.jsonc', text),
      new RegExp('Invalid JSONC in policy\\.jsonc:' + location),
    );
  }
});
