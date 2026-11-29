import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const stagedDiff = ['diff', '--cached', '--raw', '--no-abbrev', '--no-renames', '--diff-filter=AMT', '-z'];
const projectSettings = [
  '.editorconfig',
  '.gitattributes',
  '.gitignore',
  '.oxlintrc.json',
  '.prettierignore',
  '.prettierrc.json',
  'tsconfig.json',
];
const lintable = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const formattable = /\.(?:jsonc?|mdx?|ya?ml|html?|css)$/i;
const vendorDirectory = 'lib/performance/vendor/';
// The child starts directly, so Windows' native command length limit applies.
const batchLimit = 12_000;

function git(args, options) {
  const result = spawnSync('git', args, { encoding: 'utf8', windowsHide: true, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim() || `git ${args[0]} failed`);
  return result.stdout;
}

function nullSeparated(files) {
  return files.map((file) => file + '\0').join('');
}

async function readStagedDiff(files) {
  const child = spawn('git', stagedDiff, { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  const closed = once(child, 'close');
  const hash = createHash('sha256');

  async function consumeOutput() {
    let remainder = Buffer.alloc(0);
    let metadata;
    for await (const chunk of child.stdout) {
      hash.update(chunk);
      if (!files) continue;

      const data = remainder.length ? Buffer.concat([remainder, chunk]) : chunk;
      let start = 0;
      for (let end = data.indexOf(0); end !== -1; end = data.indexOf(0, start)) {
        const field = data.subarray(start, end);
        start = end + 1;
        if (!metadata) {
          metadata = field;
          continue;
        }

        const [, mode] = metadata.toString('ascii').split(' ');
        metadata = undefined;
        if (mode !== '100644' && mode !== '100755') continue;
        const file = field.toString('utf8');
        if (file.startsWith(vendorDirectory) || !(lintable.test(file) || formattable.test(file))) continue;
        // Formatter arguments are strings. A lossy decode could point to a different index entry.
        if (Buffer.from(file).equals(field)) files.push(file);
      }
      remainder = data.subarray(start);
    }
  }

  const [[status]] = await Promise.all([closed, consumeOutput()]);
  if (status !== 0) throw new Error('git diff failed');
  return hash.digest('hex');
}

function* fileBatches(files) {
  let batch = [];
  let length = 0;
  for (const file of files) {
    const argumentLength = file.length + 5;
    if (batch.length && length + argumentLength > batchLimit) {
      yield batch;
      batch = [];
      length = 0;
    }
    batch.push(file);
    length += argumentLength;
  }
  if (batch.length) yield batch;
}

function runBatches(binary, args, files, cwd) {
  for (const batch of fileBatches(files)) {
    const paths = batch.map((file) => `./${file}`);
    const result = spawnSync(process.execPath, [path.resolve('node_modules', binary), ...args, ...paths], {
      cwd,
      stdio: 'inherit',
      windowsHide: true,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`${path.basename(binary)} failed`);
  }
}

async function formatStaged() {
  const files = [];
  const originalDiff = await readStagedDiff(files);
  if (!files.length) return;

  const snapshot = fs.mkdtempSync(path.join(os.tmpdir(), 'loadwise-pre-commit-'));
  try {
    const settings = git(['ls-files', '-z', '--', ...projectSettings])
      .split('\0')
      .filter(Boolean);
    const input = nullSeparated([...new Set([...files, ...settings])]);
    const prefix = snapshot.split(path.sep).join('/') + '/';
    git(['checkout-index', `--prefix=${prefix}`, '-z', '--stdin'], { input });
    const before = new Map(files.map((file) => [file, fs.readFileSync(path.join(snapshot, file))]));

    runBatches('prettier/bin/prettier.cjs', ['--write', '--ignore-unknown', '--log-level', 'warn'], files, snapshot);
    runBatches(
      'oxlint/bin/oxlint',
      ['--deny-warnings', '--no-error-on-unmatched-pattern'],
      files.filter((file) => lintable.test(file)),
      snapshot,
    );

    const changed = files.filter((file) => !before.get(file).equals(fs.readFileSync(path.join(snapshot, file))));
    if (!changed.length) return;
    if ((await readStagedDiff()) !== originalDiff)
      throw new Error('The staged files changed while the hook was checking them. Retry the commit.');

    // Git detects mode-only working changes according to core.filemode before the index is updated.
    const unstaged = new Set();
    for (const batch of fileBatches(changed)) {
      const diff = git(['--literal-pathspecs', 'diff', '--name-only', '--no-renames', '-z', '--', ...batch]);
      for (const file of diff.split('\0').filter(Boolean)) unstaged.add(file);
    }

    // Stage only the formatter's output, even if the working file has additional edits.
    const env = {
      ...process.env,
      GIT_DIR: git(['rev-parse', '--absolute-git-dir']).trim(),
      GIT_INDEX_FILE: git(['rev-parse', '--path-format=absolute', '--git-path', 'index']).trim(),
      GIT_WORK_TREE: snapshot,
    };
    git(['--literal-pathspecs', 'add', '--pathspec-from-file=-', '--pathspec-file-nul'], {
      cwd: snapshot,
      env,
      input: nullSeparated(changed),
    });

    // Keep fully staged working files in sync. A partial file remains byte-for-byte unchanged.
    for (const file of changed) {
      if (unstaged.has(file)) continue;
      if (fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() && before.get(file).equals(fs.readFileSync(file))) {
        fs.writeFileSync(file, fs.readFileSync(path.join(snapshot, file)));
      }
    }
  } finally {
    fs.rmSync(snapshot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

try {
  await formatStaged();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
