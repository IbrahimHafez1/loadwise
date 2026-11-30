import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { packageRoot } from '../../lib/shared/package-root.js';
import {
  buildEnvelope,
  isExpectedCliError,
  parseSentryDsn,
  reportCrash,
  resolveCrashReportTarget,
  sanitizeMessage,
  sanitizeStack,
} from '../../lib/shared/system/sentry.js';

test('parseSentryDsn parses valid Sentry DSNs and rejects malformed ones', () => {
  const eu = parseSentryDsn('https://abc123@o4512506230603776.ingest.de.sentry.io/4512506234273872');
  assert.deepEqual(eu?.envelopeUrl, 'https://o4512506230603776.ingest.de.sentry.io/api/4512506234273872/envelope/');
  assert.match(eu?.authHeader ?? '', /^Sentry sentry_version=7, sentry_client=loadwise\/.+, sentry_key=abc123$/);

  assert.equal(parseSentryDsn(''), null);
  assert.equal(parseSentryDsn('not-a-url'), null);
  assert.equal(parseSentryDsn('https://o1.ingest.sentry.io/123'), null);
  assert.equal(parseSentryDsn('https://key@o1.ingest.sentry.io/not-numeric'), null);
});

test('sanitizeMessage and sanitizeStack redact local paths while preserving loadwise frames', () => {
  const msg = sanitizeMessage(
    'Failed reading C:\\Users\\Alice\\secret-repo\\src\\index.ts, /workspace/app/db.ts, and file:///home/bob/a.ts',
  );
  assert.equal(msg, 'Failed reading <path> <path>, and <path>');

  const loadwiseFile = path.join(packageRoot, 'dist', 'lib', 'shared', 'check.js');
  const stack = [
    'Error: boom',
    `    at inner (${loadwiseFile}:42:10)`,
    '    at outer (/Users/bob/private-project/dist/server.js:12:3)',
  ].join('\n');
  const frames = sanitizeStack(stack);
  assert.deepEqual(frames, [
    { filename: '<redacted>', function: 'outer' },
    { filename: 'dist/lib/shared/check.js', function: 'inner', lineno: 42, colno: 10 },
  ]);
});

test('isExpectedCliError filters user CLI usage and validation errors', () => {
  assert.equal(isExpectedCliError(new Error('Usage: loadwise --version')), true);
  assert.equal(isExpectedCliError(new Error('Unknown option: --bad')), true);
  assert.equal(isExpectedCliError(new Error('Choose either --staged or --changed-since.')), true);
  assert.equal(isExpectedCliError(new Error('--yes is only valid with --fix.')), true);
  assert.equal(isExpectedCliError(new Error('Cannot find config file foo.json')), true);
  assert.equal(
    isExpectedCliError(new Error("error TS5108: Option 'moduleResolution=Classic' has been removed.")),
    true,
  );
  assert.equal(isExpectedCliError(new Error('Expected an existing JS or TS source file: foo')), true);
  assert.equal(isExpectedCliError(new Error('--fail-on must be all or contract.')), true);
  assert.equal(isExpectedCliError(new TypeError("Cannot read properties of undefined (reading 'foo')")), false);
  assert.equal(
    isExpectedCliError(new Error("Cannot find module './missing.js' imported from /app/bin/loadwise.js")),
    false,
  );
});

test('sanitizeMessage redacts arbitrary POSIX paths and paths with spaces', () => {
  assert.equal(sanitizeMessage('Cannot open /data/alice/private-project/config.json'), 'Cannot open <path>');
  assert.equal(sanitizeMessage('Missing /Volumes/Work/repo/tsconfig.json'), 'Missing <path>');
  assert.equal(
    sanitizeMessage('Cannot open /home/alice/My Project/secret.ts in workspace'),
    'Cannot open <path> in workspace',
  );
});

test('buildEnvelope emits a 3-line envelope with release and sanitized exception', () => {
  const err = new TypeError('Bad config at C:\\Users\\Alice\\repo\\loadwise.config.json');
  const env = buildEnvelope(err, 'perf', '0.6.2', { environment: 'ci', eventId: '0123456789abcdef0123456789abcdef' });
  const lines = env.trim().split('\n');
  assert.equal(lines.length, 3);

  const header = JSON.parse(lines[0]);
  const itemHeader = JSON.parse(lines[1]);
  const payload = JSON.parse(lines[2]);

  assert.equal(header.event_id, '0123456789abcdef0123456789abcdef');
  assert.equal(itemHeader.type, 'event');
  assert.equal(payload.release, 'loadwise@0.6.2');
  assert.equal(payload.environment, 'ci');
  assert.equal(payload.tags.command, 'perf');
  assert.equal(payload.server_name, undefined);
  assert.equal(payload.exception.values[0].type, 'TypeError');
  assert.equal(payload.exception.values[0].value, 'Bad config at <path>');
});

test('reportCrash returns false without making network calls when DSN is missing or invalid', async () => {
  const prevDsn = process.env.LOADWISE_SENTRY_DSN;
  const prevReports = process.env.LOADWISE_CRASH_REPORTS;
  delete process.env.LOADWISE_SENTRY_DSN;
  delete process.env.LOADWISE_CRASH_REPORTS;
  try {
    assert.equal(await reportCrash(new Error('ignored'), 'check', undefined), false);
    assert.equal(await reportCrash(new Error('ignored'), 'check', ''), false);
    assert.equal(await reportCrash(new Error('ignored'), 'check', 'invalid-dsn'), false);
  } finally {
    if (prevDsn === undefined) delete process.env.LOADWISE_SENTRY_DSN;
    else process.env.LOADWISE_SENTRY_DSN = prevDsn;
    if (prevReports === undefined) delete process.env.LOADWISE_CRASH_REPORTS;
    else process.env.LOADWISE_CRASH_REPORTS = prevReports;
  }
});

test('resolveCrashReportTarget stays off by default and enables bundled target on opt-in', () => {
  assert.equal(resolveCrashReportTarget({ env: {} }), null);
  const viaFlag = resolveCrashReportTarget({ flagEnabled: true, env: {} });
  assert.match(
    viaFlag?.envelopeUrl ?? '',
    /^https:\/\/o4512506230603776\.ingest\.de\.sentry\.io\/api\/4512506234273872\/envelope\/$/,
  );
  const viaEnv = resolveCrashReportTarget({ env: { LOADWISE_CRASH_REPORTS: '1' } });
  assert.equal(viaEnv?.envelopeUrl, viaFlag?.envelopeUrl);
  const custom = resolveCrashReportTarget({
    flagEnabled: true,
    env: { LOADWISE_SENTRY_DSN: 'https://custom@o1.ingest.sentry.io/99' },
  });
  assert.equal(custom?.envelopeUrl, 'https://o1.ingest.sentry.io/api/99/envelope/');
});
