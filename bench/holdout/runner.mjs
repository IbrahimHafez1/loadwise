import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const manifestUrl = new URL('manifest.json', import.meta.url);
const cliPath = fileURLToPath(new URL('../../dist/bin/loadwise.js', import.meta.url));
const workRoot = join(tmpdir(), 'AI-Work');
const cacheRoot = join(workRoot, 'loadwise-heldout-upstream');
const allowedOptions = new Set(['--fetch', '--ci', '--strict', '--json']);
const maxFileBytes = 512 * 1024;
const fetchTimeoutMs = 10_000;
const scanTimeoutMs = 30_000;
const maxFetchAttempts = 3;

function verifyHash(bytes, entry) {
  if (createHash('sha256').update(bytes).digest('hex') !== entry.sha256) {
    throw new Error(`Digest mismatch for ${entry.repository}/${entry.path} at ${entry.commit}`);
  }
}

async function download(entry) {
  const url = new URL(`/${entry.repository}/${entry.commit}/${entry.path}`, 'https://raw.githubusercontent.com');
  let failure;
  for (let attempt = 0; attempt < maxFetchAttempts; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(fetchTimeoutMs), redirect: 'error' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (Number(response.headers.get('content-length')) > maxFileBytes)
        throw new Error('Source exceeds the byte limit');
      const chunks = [];
      let receivedBytes = 0;
      for await (const chunk of response.body) {
        receivedBytes += chunk.byteLength;
        if (receivedBytes > maxFileBytes) throw new Error('Source exceeds the byte limit');
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    } catch (error) {
      failure = error;
    }
  }
  throw new Error(`Unable to fetch ${entry.repository}/${entry.path} at ${entry.commit}: ${failure.message}`);
}

async function loadEvidence(entry, useNetwork, cacheDirectory) {
  if (!/^[\w][\w.-]*$/.test(entry.file)) throw new Error(`Invalid cache filename: ${entry.file}`);
  const filePath = join(cacheDirectory, entry.file);
  let bytes;
  try {
    bytes = await readFile(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    if (!useNetwork) {
      throw new Error(
        `Missing cached ${entry.file}. Run npm run bench:holdout -- --fetch to hydrate the pinned files.`,
      );
    }
    bytes = await download(entry);
    verifyHash(bytes, entry);
    await mkdir(cacheDirectory, { recursive: true });
    const pending = join(cacheDirectory, `${entry.file}.${randomUUID()}.tmp`);
    await writeFile(pending, bytes);
    await rename(pending, filePath);
  }
  verifyHash(bytes, entry);
  const lines = bytes.toString('utf8').split(/\r?\n/);
  for (const check of entry.checks ?? []) {
    if (!lines[check.line - 1]?.includes(check.anchor)) {
      throw new Error(`Missing review anchor in ${entry.repository}/${entry.path} at line ${check.line}`);
    }
  }
  return { bytes, lines };
}

function scan(files, scanDirectory) {
  const result = spawnSync(process.execPath, [cliPath, 'perf', ...files, '--engine', 'js', '--json'], {
    cwd: scanDirectory,
    env: { ...process.env, LOADWISE_CRASH_REPORTS: '0', LOADWISE_SENTRY_DSN: '', LOADWISE_NO_CACHE: '1' },
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    timeout: scanTimeoutMs,
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (![0, 1, 2].includes(result.status)) throw new Error(`Scanner exited with status ${result.status}`);
  let data;
  try {
    data = JSON.parse(result.stdout);
  } catch {
    throw new Error(
      `Scanner could not produce JSON. Build Loadwise before running the holdout. ${result.stderr.trim()}`,
    );
  }
  if (data.engine !== 'js' || !Array.isArray(data.findings)) {
    throw new Error('Expected a JavaScript-engine performance report');
  }
  return { data, status: result.status, stderr: result.stderr };
}

function resultFor(entry, check, findings) {
  const matching = findings.filter(
    (finding) =>
      basename(finding.file) === entry.file &&
      finding.ruleId === check.rule &&
      finding.line === check.line &&
      !finding.contextualReason,
  );
  const observed = matching.length;
  const verdict = observed === check.expected ? 'pass' : observed === check.baseline ? 'known-gap' : 'new-mismatch';
  return {
    repository: entry.repository,
    commit: entry.commit,
    path: entry.path,
    rule: check.rule,
    purpose: check.purpose ?? 'holdout',
    line: check.line,
    expected: check.expected,
    observed,
    verdict,
    reason: check.reason,
    findingIds: matching.map((finding) => finding.id),
  };
}

function flowCoverage(entry, lines, scanDirectory) {
  const { data, status, stderr } = scan([entry.file], scanDirectory);
  const isFlowSource = lines.some((line) => line.includes('@flow'));
  const scanned = status !== 2 && data.scannedFiles === 1 && !data.skippedFiles?.length;
  const explicitlySkipped =
    status === 2 &&
    data.scannedFiles === 0 &&
    data.skippedFiles?.length === 1 &&
    basename(data.skippedFiles[0].file) === entry.file &&
    stderr.includes('Flow syntax is not supported');
  if (!isFlowSource || !(scanned || explicitlySkipped)) {
    throw new Error(`Unclassified Flow coverage result for ${entry.repository}/${entry.path}`);
  }
  return {
    repository: entry.repository,
    commit: entry.commit,
    path: entry.path,
    coverage: scanned ? 'flow-scanned' : 'flow-skipped',
  };
}

async function collectChecks(manifest, useNetwork, cacheDirectory, scanDirectory) {
  const diagnostics = [];
  const coverage = [];
  const sourceEntries = [];
  for (const entry of manifest) {
    const { bytes, lines } = await loadEvidence(entry, useNetwork, cacheDirectory);
    if (entry.coverage === 'packaging') {
      if (
        !lines.some((line) => line.includes('. prepare_vscode.sh')) ||
        !lines.some((line) => line.includes('npm run gulp vscode-min-prepack'))
      ) {
        throw new Error(`Missing packaging evidence for ${entry.repository}`);
      }
      coverage.push({
        repository: entry.repository,
        commit: entry.commit,
        path: entry.path,
        coverage: 'packaging-verified',
      });
    } else {
      // Scan the bytes we verified, even if another process changes the shared cache.
      await writeFile(join(scanDirectory, entry.file), bytes, { flag: 'wx' });
      if (entry.coverage === 'flow') coverage.push(flowCoverage(entry, lines, scanDirectory));
      else sourceEntries.push(entry);
    }
  }

  const { data, status } = scan(
    sourceEntries.map((entry) => entry.file),
    scanDirectory,
  );
  if (status === 2 || data.scannedFiles !== sourceEntries.length || data.skippedFiles?.length) {
    throw new Error(`Expected ${sourceEntries.length} source files. Scanner checked ${data.scannedFiles ?? 0}.`);
  }
  for (const entry of sourceEntries) {
    for (const check of entry.checks) diagnostics.push(resultFor(entry, check, data.findings));
  }

  return { repositories: new Set(manifest.map((entry) => entry.repository)).size, diagnostics, coverage };
}

async function main(args) {
  if (args.some((option) => !allowedOptions.has(option))) {
    throw new Error('Usage: npm run bench:holdout -- [--fetch] [--ci | --strict] [--json]');
  }
  const manifestBytes = await readFile(manifestUrl);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const cacheDirectory = join(cacheRoot, createHash('sha256').update(manifestBytes).digest('hex'));
  await mkdir(workRoot, { recursive: true });
  const scanDirectory = await mkdtemp(join(workRoot, 'loadwise-holdout-scan-'));
  let json;
  try {
    json = await collectChecks(manifest, args.includes('--fetch'), cacheDirectory, scanDirectory);
  } finally {
    await rm(scanDirectory, { recursive: true, force: true });
  }
  const { diagnostics, coverage } = json;
  if (args.includes('--json')) {
    console.log(JSON.stringify(json, null, 2));
  } else {
    for (const entry of diagnostics) {
      console.log(
        `${entry.verdict} ${entry.repository}/${entry.path}:${entry.line} ${entry.rule} (${entry.observed} observed, ${entry.expected} expected)`,
      );
    }
    for (const entry of coverage) console.log(`${entry.coverage} ${entry.repository}/${entry.path}`);
    console.log(
      `${json.repositories} repositories, ${diagnostics.length} diagnostic checks, ${coverage.length} coverage controls`,
    );
  }

  const mismatch = diagnostics.some((entry) => entry.verdict === 'new-mismatch');
  const strictGap = args.includes('--strict') && diagnostics.some((entry) => entry.verdict === 'known-gap');
  if ((args.includes('--ci') || args.includes('--strict')) && (mismatch || strictGap)) process.exitCode = 1;
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 2;
});
