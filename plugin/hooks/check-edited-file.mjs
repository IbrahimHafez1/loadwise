// PostToolUse hook: runs the project's local loadwise on the file Claude just edited.
// It must never break a session, so every failure path ends in a silent exit 0.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
// The only files the accessibility checker reads besides the script files that can hold JSX.
const MARKUP_EXTENSIONS = new Set(['.html', '.htm', '.vue', '.svelte']);
const ACCESSIBILITY_EXTENSIONS = new Set(['.tsx', '.jsx', ...MARKUP_EXTENSIONS]);
const DEFAULT_TIMEOUT_MS = 20000;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;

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

function runLoadwise(binary, args, cwd, deadline) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return null;
  const launcher = launcherFor(binary, args);
  const result = spawnSync(launcher.command, launcher.args, {
    cwd,
    encoding: 'utf8',
    timeout: remaining,
    windowsHide: true,
    maxBuffer: MAX_OUTPUT_BYTES,
  });
  if (result.error || result.signal) return null;
  try {
    return JSON.parse(result.stdout);
  } catch {
    return null;
  }
}

function findingsFor(report, relativeFile, checkerCommand) {
  const findings = report && Array.isArray(report.findings) ? report.findings : [];
  return findings
    .filter((finding) => path.normalize(finding.file ?? '') === relativeFile)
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
    const action = finding.fixable
      ? ` ${finding.fix?.requiresReview ? 'Review-marked fix' : 'Fix'} from ${projectRoot}: npx loadwise ${finding.checkerCommand} ${target} --fix --only ${finding.id}`
      : ' Manual finding. On an authorized fix request, inspect the callers, implement a justified edit here and run the relevant tests.';
    return `- #${finding.id} ${finding.ruleId} at ${relativeFile}:${finding.line}: ${finding.message}${action}`;
  });
  return `loadwise found ${findings.length} issue(s) in ${relativeFile}. Check each finding against the actual code, callers and tests. Apply or adapt a justified change within the user's request. Keep intentional behavior and explain why.\n${lines.join('\n')}`;
}

function sourceFindings(local, relativeFile, safeRelativeFile, deadline) {
  const perfReport = runLoadwise(local.binary, ['perf', safeRelativeFile, '--json'], local.projectRoot, deadline);
  const relReport = runLoadwise(local.binary, ['rel', safeRelativeFile, '--json'], local.projectRoot, deadline);
  const secReport = runLoadwise(local.binary, ['sec', safeRelativeFile, '--json'], local.projectRoot, deadline);
  // maint has no explicit-file mode, so scan the uncommitted changes and keep this file's findings.
  const maintReport = runLoadwise(
    local.binary,
    ['maint', '--changed-since', 'HEAD', '--json'],
    local.projectRoot,
    deadline,
  );
  return [
    ...findingsFor(perfReport, relativeFile, 'perf'),
    ...findingsFor(relReport, relativeFile, 'rel'),
    ...findingsFor(maintReport, relativeFile, 'maint'),
    ...findingsFor(secReport, relativeFile, 'sec'),
  ];
}

function hasInlineTemplate(filename) {
  try {
    return fs.readFileSync(filename, 'utf8').includes('@Component');
  } catch {
    // Each source checker can report its own coverage even if the optional template probe fails.
    return false;
  }
}

function main() {
  const input = JSON.parse(readStdin());
  const filePath = input?.tool_input?.file_path;
  if (typeof filePath !== 'string') return;
  const extension = path.extname(filePath).toLowerCase();
  const isSourceFile = SOURCE_EXTENSIONS.has(extension);
  if (!isSourceFile && !MARKUP_EXTENSIONS.has(extension)) return;
  const suppliedRoot = path.resolve(input?.cwd ?? process.cwd());
  const suppliedFile = path.resolve(suppliedRoot, filePath);
  if (path.relative(suppliedRoot, suppliedFile).split(path.sep).includes('node_modules')) return;
  // The client can send the folder and the edited file through different spellings of one path.
  const workspaceRoot = fs.realpathSync.native(suppliedRoot);
  const absoluteFile = fs.realpathSync.native(suppliedFile);
  if (path.relative(workspaceRoot, absoluteFile).split(path.sep).includes('node_modules')) return;
  const local = findLocalBinary(path.dirname(absoluteFile), workspaceRoot);
  if (!local) return;
  const relativeFile = path.relative(local.projectRoot, absoluteFile);
  if (
    relativeFile === '..' ||
    relativeFile.startsWith('..' + path.sep) ||
    relativeFile.split(path.sep).includes('node_modules')
  )
    return;
  const safeRelativeFile = relativeFile.startsWith('-') ? `./${relativeFile}` : relativeFile;
  const parsedTimeout = Number(process.env.LOADWISE_HOOK_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : DEFAULT_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  // Match the accessibility analyzer's inline Angular template prefilter for script extensions.
  const checkAccessibility =
    ACCESSIBILITY_EXTENSIONS.has(extension) || (isSourceFile && hasInlineTemplate(absoluteFile));
  const findings = [
    ...(isSourceFile ? sourceFindings(local, relativeFile, safeRelativeFile, deadline) : []),
    ...(checkAccessibility
      ? findingsFor(
          runLoadwise(local.binary, ['a11y', safeRelativeFile, '--json'], local.projectRoot, deadline),
          relativeFile,
          'a11y',
        )
      : []),
  ];
  if (findings.length === 0) return;
  process.stdout.write(
    JSON.stringify({ decision: 'block', reason: formatFeedback(local.projectRoot, relativeFile, findings) }),
  );
}

try {
  main();
} catch {
  // Swallowed on purpose: a checker problem must not interrupt the session.
}
process.exitCode = 0;
