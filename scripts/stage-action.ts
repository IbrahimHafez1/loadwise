import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Node runs this file as .ts straight from an unbuilt Action checkout, where no compiled module
// exists to import, so it finds the package root itself: above scripts/ as .ts, above
// dist/scripts/ once compiled.
const source = path.resolve(import.meta.dirname, import.meta.filename.endsWith('.ts') ? '..' : '../..');
const runtime = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'loadwise-runtime-'));
const prebuilt = fs.existsSync(path.join(source, 'dist/bin/github-action.js'));
// Keep the Action's runtime independent of npm's publish inventory. The prebuilt CLI still uses
// the root-level vendor compiler and YAML/schema assets.
const runtimeEntries = [
  'package.json',
  'package-lock.json',
  'polyglot',
  'schema',
  ...(prebuilt
    ? ['dist/bin', 'dist/lib', 'dist/polyglot', 'lib/performance/vendor']
    : ['bin', 'lib', 'tsconfig.json', 'tsconfig.action.json']),
];
for (const entry of runtimeEntries) {
  const origin = path.join(source, entry);
  if (!fs.existsSync(origin)) continue;
  const destination = path.join(runtime, entry);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.cpSync(origin, destination, { recursive: true, filter: (entry) => !entry.endsWith('.map') });
}

console.log(runtime);
