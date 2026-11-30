import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { createVSIX } from '@vscode/vsce';
import { currentTarget, vsixFilename } from '../dist/lib/editor/release-vsix.js';

const editor = import.meta.dirname;
const root = path.dirname(editor);
const target = currentTarget();
const npmCli = process.env.npm_execpath;
const execute = promisify(execFile);

async function readManifest(directory) {
  return JSON.parse(await fs.readFile(path.join(directory, 'package.json'), 'utf8'));
}

async function npm(directory, args) {
  const { stdout, stderr } = await execute(process.execPath, [npmCli, ...args], {
    cwd: directory,
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (stderr) process.stderr.write(stderr);
  return stdout;
}

// Build from the same files and dependency locks that ship to CLI users. Each VSIX contains the native
// parsers for its target, so opening an editor never needs a package manager or a binary download.
async function installRuntime(source, destination) {
  await Promise.all(
    ['package.json', 'package-lock.json'].map((file) =>
      fs.copyFile(path.join(source, file), path.join(destination, file)),
    ),
  );
  await npm(destination, [
    'ci',
    '--omit=dev',
    '--include=optional',
    '--ignore-scripts',
    '--no-bin-links',
    '--no-audit',
    '--no-fund',
  ]);
  await fs.unlink(path.join(destination, 'package-lock.json'));
}

async function stageServer(stage) {
  const server = path.join(stage, 'server');
  await fs.mkdir(server);
  await installRuntime(root, server);
  const [inventory] = JSON.parse(await npm(root, ['pack', '--dry-run', '--ignore-scripts', '--json']));
  for (const { path: relative } of inventory.files) {
    if (relative.startsWith('docs/')) continue;
    const destination = path.join(server, relative);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.copyFile(path.join(root, relative), destination);
  }
  const serverRequire = createRequire(path.join(server, 'package.json'));
  const astGrep = serverRequire('@ast-grep/cli/postinstall.js').resolveBinaryPath();
  if (!astGrep) throw new Error(`Missing ast-grep for ${target}`);
  const compiler = await import(
    pathToFileURL(path.join(server, 'lib/performance/vendor/typescript/lib/getExePath.js')).href
  );
  await Promise.all(
    [astGrep, compiler.default()].map((executable) => execute(executable, ['--version'], { windowsHide: true })),
  );
}

async function packageExtension(stage) {
  await stageServer(stage);
  await installRuntime(editor, stage);
  await Promise.all(
    ['extension.js', 'project-cli.js', 'README.md'].map((file) =>
      fs.copyFile(path.join(editor, file), path.join(stage, file)),
    ),
  );
  await fs.copyFile(path.join(root, 'LICENSE'), path.join(stage, 'LICENSE'));
  // The ast-grep npm packages declare MIT but omit its copyright notice.
  await fs.cp(path.join(editor, 'licenses'), path.join(stage, 'licenses'), { recursive: true });
  const { version } = await readManifest(root);
  const manifest = { ...(await readManifest(stage)), version };
  await fs.writeFile(path.join(stage, 'package.json'), JSON.stringify(manifest, null, 2));
  const filename = vsixFilename(version, target);
  const artifact = path.join(path.dirname(stage), filename);
  // vsce uses SOURCE_DATE_EPOCH to sort entries and normalize timestamps across builds.
  process.env.SOURCE_DATE_EPOCH ??= String(Date.UTC(2000, 0, 1) / 1000);
  process.env.TZ = 'UTC';
  await createVSIX({
    cwd: stage,
    target,
    packagePath: artifact,
    useYarn: false,
    ignoreFile: path.join(editor, '.vscodeignore'),
  });
  const output = path.join(editor, 'dist', filename);
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.copyFile(artifact, output);
  process.stdout.write(output + '\n');
}

if (!npmCli) throw new Error('Run npm run editor:package from the repository.');
const scratch = path.join(os.tmpdir(), 'AI-Work');
await fs.mkdir(scratch, { recursive: true });
// npm lists dependencies by real path. Give vsce the same root when TMPDIR uses a symlink (e.g. macOS /var).
const workspace = await fs.mkdtemp(path.join(await fs.realpath(scratch), 'loadwise-vsix-'));
const stage = path.join(workspace, 'extension');
await fs.mkdir(stage);
try {
  await packageExtension(stage);
} finally {
  await fs.rm(workspace, { recursive: true, force: true });
}
