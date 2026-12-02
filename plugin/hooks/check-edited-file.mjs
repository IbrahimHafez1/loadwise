// PostToolUse hook: runs the project's local loadwise on the file Claude just edited.
// It must never break a session, so every failure path ends in a silent exit 0.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
// The only files the accessibility checker reads besides the script files that can hold JSX.
const MARKUP_EXTENSIONS = new Set(['.html', '.htm', '.vue', '.svelte']);
const ACCESSIBILITY_EXTENSIONS = new Set(['.tsx', '.jsx', ...MARKUP_EXTENSIONS]);
const POLYGLOT_EXTENSIONS = new Set(['.py', '.go', '.java', '.cs', '.rs']);
const DOCKERFILE_NAME = /^(?:.+\.)?Dockerfile(?:\..+)?$/i;
const NON_MIGRATION_DIRECTORIES = new Set(['node_modules', 'dist', 'build', 'coverage', 'fixtures', '__fixtures__']);
const DEFAULT_TIMEOUT_MS = 20000;
// Node timers above this limit fire after 1 ms.
const MAX_TIMEOUT_MS = 2 ** 31 - 1;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const CONCURRENT_CHECKERS = 2;

function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function findLocalBinary(startDirectory, stopRoot) {
  let directory = path.resolve(startDirectory);
  const boundary = path.resolve(stopRoot);
  for (;;) {
    const rel = path.relative(boundary, directory);
    if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return null;
    const installedPackage = path.join(directory, 'node_modules', 'loadwise');
    for (const entryPath of ['dist/bin/loadwise.js', 'bin/loadwise.js']) {
      const entry = path.join(installedPackage, entryPath);
      if (fs.existsSync(entry)) return { projectRoot: directory, binary: entry };
    }
    const candidate = path.join(directory, 'node_modules', '.bin', 'loadwise');
    if (fs.existsSync(candidate)) return { projectRoot: directory, binary: candidate };
    if (directory === boundary) return null;
    const parent = path.dirname(directory);
    if (parent === directory) return null;
    directory = parent;
  }
}

function launcherFor(binary, args) {
  if (binary.endsWith('.js') || binary.endsWith('.cjs')) return { command: process.execPath, args: [binary, ...args] };
  const firstLine = fs.readFileSync(binary, 'utf8').split('\n', 1)[0];
  if (firstLine.startsWith('#!') && firstLine.includes('node')) {
    return { command: process.execPath, args: [binary, ...args] };
  }
  return { command: binary, args };
}

async function runLoadwise(binary, args, cwd, deadline) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return null;
  const launcher = launcherFor(binary, args);
  return new Promise((resolve) => {
    execFile(
      launcher.command,
      launcher.args,
      {
        cwd,
        encoding: 'utf8',
        timeout: remaining,
        killSignal: 'SIGKILL',
        windowsHide: true,
        maxBuffer: MAX_OUTPUT_BYTES,
      },
      (error, stdout) => {
        if (error && (typeof error.code !== 'number' || error.killed || error.signal)) return resolve(null);
        try {
          const report = JSON.parse(stdout);
          resolve(Array.isArray(report?.findings) ? report : null);
        } catch {
          resolve(null);
        }
      },
    );
  });
}

function findingsFor(report, projectRoot, relativeFile, checkerCommand) {
  const findings = report && Array.isArray(report.findings) ? report.findings : [];
  return findings
    .filter(
      (finding) =>
        typeof finding?.file === 'string' &&
        path.relative(projectRoot, path.resolve(projectRoot, finding.file)) === relativeFile,
    )
    .map((finding) => ({ ...finding, checkerCommand }));
}

function quoteTarget(relativeFile, platform = process.platform) {
  const normalized = './' + relativeFile.split(path.sep).join('/');
  if (platform === 'win32') return "'" + normalized.replaceAll("'", "''") + "'";
  return "'" + normalized.replaceAll("'", "'\\''") + "'";
}

function formatFeedback(projectRoot, relativeFile, findings) {
  const sourceArgument = quoteTarget(relativeFile);
  const lines = findings.map((finding) => {
    const target = finding.checkerCommand === 'maint' ? '.' : sourceArgument;
    const action =
      finding.fixable && finding.checkerCommand
        ? ` ${finding.fix?.requiresReview ? 'Review-marked fix' : 'Fix'} from ${projectRoot}: npx loadwise ${finding.checkerCommand} ${target} --fix --only ${finding.id}`
        : ' Manual finding. On an authorized fix request, inspect the callers, implement a justified edit here and run the relevant tests.';
    return `- #${finding.id} ${finding.ruleId} at ${relativeFile}:${finding.line}: ${finding.message}${action}`;
  });
  return `loadwise found ${findings.length} issue(s) in ${relativeFile}. Check each finding against the actual code, callers and tests. Apply or adapt a justified change within the user's request. Keep intentional behavior and explain why.\n${lines.join('\n')}`;
}

async function checkFindings(local, relativeFile, deadline, checks) {
  const reports = [];
  const pending = checks.entries();
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENT_CHECKERS, checks.length) }, async () => {
      for (const [index, { args, fixCommand }] of pending) {
        const report = await runLoadwise(local.binary, [...args, '--json'], local.projectRoot, deadline);
        reports[index] = findingsFor(report, local.projectRoot, relativeFile, fixCommand);
      }
    }),
  );
  return reports.flat();
}

function hasInlineTemplate(filename) {
  try {
    return fs.readFileSync(filename, 'utf8').includes('@Component');
  } catch {
    // Each source checker can report its own coverage even if the optional template probe fails.
    return false;
  }
}

function isSqlMigration(filename, workspaceRoot) {
  const directory = path.dirname(filename);
  const segments = path.relative(workspaceRoot, directory).toLowerCase().split(path.sep);
  if (segments.some((segment) => segment.startsWith('.') || NON_MIGRATION_DIRECTORIES.has(segment))) return false;
  // Use the discovery conventions available beside the edited file without walking the project.
  return segments.includes('migrations') || fs.existsSync(path.join(directory, 'meta', '_journal.json'));
}

async function main() {
  const input = JSON.parse(readStdin());
  const filePath = input?.tool_input?.file_path;
  if (typeof filePath !== 'string') return;
  const extension = path.extname(filePath).toLowerCase();
  const isSourceFile = SOURCE_EXTENSIONS.has(extension);
  const isPolyglot = POLYGLOT_EXTENSIONS.has(extension);
  const isSql = extension === '.sql';
  const isDockerfile = DOCKERFILE_NAME.test(path.basename(filePath));
  if (!isSourceFile && !MARKUP_EXTENSIONS.has(extension) && !isPolyglot && !isSql && !isDockerfile) return;
  const suppliedRoot = path.resolve(input?.cwd ?? process.cwd());
  const suppliedFile = path.resolve(suppliedRoot, filePath);
  if (path.relative(suppliedRoot, suppliedFile).split(path.sep).includes('node_modules')) return;
  // The client can send the folder and the edited file through different spellings of one path.
  const workspaceRoot = fs.realpathSync.native(suppliedRoot);
  const absoluteFile = fs.realpathSync.native(suppliedFile);
  if (path.relative(workspaceRoot, absoluteFile).split(path.sep).includes('node_modules')) return;
  const local = findLocalBinary(path.dirname(absoluteFile), workspaceRoot);
  if (!local) return;
  const isMigration = isSql && isSqlMigration(absoluteFile, workspaceRoot);
  if (isSql && !isMigration && !isDockerfile) return;
  const relativeFile = path.relative(local.projectRoot, absoluteFile);
  if (
    relativeFile === '..' ||
    relativeFile.startsWith('..' + path.sep) ||
    relativeFile.split(path.sep).includes('node_modules')
  )
    return;
  const safeRelativeFile = relativeFile.startsWith('-') ? `./${relativeFile}` : relativeFile;
  const parsedTimeout = Number(process.env.LOADWISE_HOOK_TIMEOUT_MS);
  const timeoutMs =
    Number.isInteger(parsedTimeout) && parsedTimeout > 0 && parsedTimeout <= MAX_TIMEOUT_MS
      ? parsedTimeout
      : DEFAULT_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  // Match the accessibility analyzer's inline Angular template prefilter for script extensions.
  const checkAccessibility =
    ACCESSIBILITY_EXTENSIONS.has(extension) || (isSourceFile && hasInlineTemplate(absoluteFile));
  const checks = [];
  if (isSourceFile) {
    for (const checker of ['perf', 'sec']) checks.push({ args: [checker, safeRelativeFile], fixCommand: checker });
  }
  if (checkAccessibility) checks.push({ args: ['a11y', safeRelativeFile], fixCommand: 'a11y' });
  if (isSourceFile) {
    checks.push({ args: ['rel', safeRelativeFile], fixCommand: 'rel' });
    // maint has no explicit-file mode, so scan the uncommitted changes and keep this file's findings.
    checks.push({ args: ['maint', '--changed-since', 'HEAD'], fixCommand: 'maint' });
  }
  if (isPolyglot) {
    for (const checker of ['perf', 'rel', 'sec']) checks.push({ args: [checker, 'polyglot', safeRelativeFile] });
  }
  if (isMigration) checks.push({ args: ['rel', 'migrations', safeRelativeFile] });
  if (isDockerfile) checks.push({ args: ['sec', '--changed-since', 'HEAD'] });
  const findings = await checkFindings(local, relativeFile, deadline, checks);
  if (findings.length === 0) return;
  process.stdout.write(
    JSON.stringify({ decision: 'block', reason: formatFeedback(local.projectRoot, relativeFile, findings) }),
  );
}

try {
  await main();
} catch {
  // Swallowed on purpose: a checker problem must not interrupt the session.
}
process.exitCode = 0;
