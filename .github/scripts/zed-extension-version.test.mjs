import assert from 'node:assert/strict';
import test from 'node:test';
import { manifestVersion, zedVersionError } from './zed-extension-version.mjs';

const manifest = (version) => `id = "loadwise"\nname = "Loadwise"\nversion = "${version}"\nschema_version = 1\n`;

test('reads the extension version from the manifest', () => {
  assert.equal(manifestVersion(manifest('0.2.0')), '0.2.0');
  assert.equal(manifestVersion('id = "loadwise"\n'), undefined);
});

test('a release fails when the Zed extension changed without a version bump', () => {
  const error = zedVersionError(['integrations/zed/src/lib.rs'], manifest('0.2.0'), manifest('0.2.0'));
  assert.match(error, /integrations\/zed\/src\/lib\.rs/);
  assert.match(error, /0\.2\.0/);
});

test('a release passes when the Zed extension is unchanged, bumped or new', () => {
  assert.equal(zedVersionError([], manifest('0.2.0'), manifest('0.2.0')), undefined);
  assert.equal(zedVersionError(['integrations/zed/src/lib.rs'], manifest('0.2.0'), manifest('0.2.1')), undefined);
  assert.equal(zedVersionError(['integrations/zed/extension.toml'], undefined, manifest('0.1.0')), undefined);
});
