import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Node runs this file as .ts straight from an unbuilt Action checkout, where no compiled module
// exists to import, so it finds the package root itself: above scripts/ as .ts, above
// dist/scripts/ once compiled.
const source = path.resolve(import.meta.dirname, import.meta.filename.endsWith('.ts') ? '..' : '../..');
const runnerTemp = fs.realpathSync.native(process.env.RUNNER_TEMP || os.tmpdir());
const runtimePrefix = 'loadwise-runtime-';

function cleanupRuntime(filename: string): void {
  const runtime = path.resolve(filename);
  const name = path.basename(runtime);
  if (
    path.dirname(runtime) !== runnerTemp ||
    !name.startsWith(runtimePrefix) ||
    !/^[a-z0-9]{6}$/i.test(name.slice(runtimePrefix.length))
  ) {
    throw new Error('Expected a staged runtime directory in RUNNER_TEMP.');
  }
  // SARIF is written to a different directory and remains available to the upload step.
  fs.rmSync(runtime, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

function stageRuntime(): string {
  const runtime = fs.mkdtempSync(path.join(runnerTemp, runtimePrefix));
  const prebuilt = fs.existsSync(path.join(source, 'dist/bin/github-action.js'));
  const runtimeEntries = [
    'package.json',
    'package-lock.json',
    'polyglot',
    'schema',
    'scripts/setup-dev-hooks.mjs',
    ...(prebuilt
      ? ['dist/bin', 'dist/lib', 'dist/polyglot', 'lib/performance/vendor']
      : ['bin', 'lib', 'tsconfig.json', 'tsconfig.action.json']),
  ];
  try {
    for (const entry of runtimeEntries) {
      const origin = path.join(source, entry);
      if (!fs.existsSync(origin)) continue;
      const destination = path.join(runtime, entry);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.cpSync(origin, destination, { recursive: true, filter: (filename) => !filename.endsWith('.map') });
    }
  } catch (error) {
    try {
      cleanupRuntime(runtime);
    } catch {
      console.warn('Could not clean the partially staged Loadwise runtime.');
    }
    throw error;
  }
  return runtime;
}

if (process.argv[2] === '--cleanup') cleanupRuntime(process.argv[3] ?? '');
else console.log(stageRuntime());
