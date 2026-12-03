import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

interface PackageManifest {
  files: string[];
}

// Node runs this file as .ts straight from an unbuilt Action checkout, where no compiled module
// exists to import, so it finds the package root itself: above scripts/ as .ts, above
// dist/scripts/ once compiled.
const source = path.resolve(import.meta.dirname, import.meta.filename.endsWith('.ts') ? '..' : '../..');
const { files }: PackageManifest = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8'));
const runtime = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'loadwise-runtime-'));
const prebuilt = fs.existsSync(path.join(source, 'dist/bin/github-action.js'));
const compiledPrefix = 'dist/';

// A prebuilt checkout ships its `files` as they are. An unbuilt one copies the sources each dist/
// entry compiles from, plus tsconfig.json, so the Action can compile them into the runtime's dist/.
const runtimeEntries = new Set([
  'package.json',
  'package-lock.json',
  // The staged manifest still runs prepare. The script does nothing without a Git checkout.
  'scripts/setup-dev-hooks.mjs',
  ...(prebuilt ? [] : ['tsconfig.json']),
  ...files.map((entry) => (prebuilt || !entry.startsWith(compiledPrefix) ? entry : entry.slice(compiledPrefix.length))),
]);
for (const entry of runtimeEntries) {
  const origin = path.join(source, entry);
  if (!fs.existsSync(origin)) continue;
  const destination = path.join(runtime, entry);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.cpSync(origin, destination, { recursive: true });
}

console.log(runtime);
