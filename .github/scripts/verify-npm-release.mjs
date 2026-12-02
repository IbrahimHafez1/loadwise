import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function verifyNpmRelease(version, commit, registry, artifact) {
  if (registry?.name !== 'loadwise' || registry.version !== version) {
    throw new Error(`The approved npm version is not loadwise@${version}.`);
  }
  if (registry.gitHead && registry.gitHead !== commit) {
    throw new Error('npm reports a different commit from the verified release run.');
  }
  const expected = 'sha512-' + createHash('sha512').update(artifact).digest('base64');
  if (registry.dist?.integrity !== expected) {
    throw new Error('The approved npm package has a different integrity hash from the verified tarball.');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [version, commit, registryFile, tarball] = process.argv.slice(2);
  verifyNpmRelease(version, commit, JSON.parse(fs.readFileSync(registryFile, 'utf8')), fs.readFileSync(tarball));
}
