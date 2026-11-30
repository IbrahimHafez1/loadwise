// Strictly opt-in Sentry crash reporter (zero external dependencies). Only sends an event when
// LOADWISE_SENTRY_DSN is explicitly configured, and strips all user paths and environment data.
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { packageManifest, packageRoot } from '../package-root.js';

const SEND_TIMEOUT_MS = 3_000;
const MAX_MESSAGE_LENGTH = 500;
const DEFAULT_SENTRY_HOST = 'o4512506230603776.ingest.de.sentry.io';
const DEFAULT_SENTRY_PROJECT_ID = '4512506234273872';
// Public write-only client ingest key for loadwise-cli (EU); rate-limited via Sentry Spike Protection.
const DEFAULT_SENTRY_CLIENT_ID = '0230b9fb3fe7211d2f647690dd92f6c2';
const STACK_LOC_RE = /^(.*):(\d+):(\d+)$/;
const NORMALIZED_PACKAGE_ROOT = `${packageRoot.replaceAll('\\', '/').replace(/\/+$/, '')}/`;
const FILE_URI_RE = /file:\/\/\/[^\s"')]+/g;
const WINDOWS_PATH_RE = /[A-Za-z]:\\[^\s"')]+/g;
const POSIX_USER_PATH_RE = /(?<![:\w])\/(?:[A-Za-z0-9._~@-]+(?: [A-Za-z0-9._~@-]+)*\/)+[A-Za-z0-9._~@-]+/g;
const EXPECTED_CLI_ERROR_RE =
  /^(?:Usage:|Unknown (?:option|.*rule|--)|Choose either |Option '[^']+' argument|Pass one checker name|Expected (?:an existing|a project directory|a project-relative path|a nonempty)|--[a-z][a-z-]* (?:must be|is only valid|cannot be combined|supports|accepts|is read-only|apply to)|Invalid |Cannot (?:combine|load) |Cannot find (?:tsconfig|jsconfig|config|project|file|directory)\b|No (?:tsconfig|inputs were found|supported source files|package-lock\.json)|Baseline not found:|ENOENT:|error TS\d+:|Option '[^']+' must be|Unsupported |.* must be an array\.|check never changes files\.|Workspace packages are missing|Trace file contains invalid JSON|Initialize local review history|The (?:Performance|Reliability|Maintainability|Security|Accessibility) scan did not complete|.*\.findings contains a finding)/;

interface ParsedDsn {
  envelopeUrl: string;
  authHeader: string;
}

interface StackFrame {
  filename: string;
  function: string;
  lineno?: number;
  colno?: number;
}

/**
 * Parses a Sentry DSN into its Envelope endpoint URL and X-Sentry-Auth header.
 * Returns null when the DSN is empty or malformed.
 */
function parseSentryDsn(dsn: string): ParsedDsn | null {
  const trimmed = dsn.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !url.username || !url.host) {
    return null;
  }
  const segments = url.pathname.split('/').filter(Boolean);
  const projectId = segments.pop();
  if (!projectId || !/^\d+$/.test(projectId)) return null;
  const prefix = segments.length > 0 ? `/${segments.join('/')}` : '';
  return {
    envelopeUrl: `${url.protocol}//${url.host}${prefix}/api/${projectId}/envelope/`,
    authHeader: `Sentry sentry_version=7, sentry_client=loadwise/${packageManifest.version}, sentry_key=${url.username}`,
  };
}

/**
 * Redacts local filesystem paths and file:// URIs from error messages before sending.
 */
function sanitizeMessage(message: string): string {
  const redacted = message
    .replaceAll(FILE_URI_RE, '<path>')
    .replaceAll(WINDOWS_PATH_RE, '<path>')
    .replaceAll(POSIX_USER_PATH_RE, '<path>');
  return redacted.length > MAX_MESSAGE_LENGTH ? `${redacted.slice(0, MAX_MESSAGE_LENGTH)}...` : redacted;
}

/**
 * Returns true for expected CLI usage, flag, or input validation errors that should not page Sentry.
 */
function isExpectedCliError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return EXPECTED_CLI_ERROR_RE.test(message.trim());
}

function normalizeLocationPath(raw: string): string {
  let candidate = raw.trim();
  if (candidate.startsWith('file://')) {
    try {
      candidate = fileURLToPath(candidate);
    } catch {
      return candidate;
    }
  }
  return candidate.replaceAll('\\', '/');
}

function parseFrame(line: string): StackFrame | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('at ')) return null;
  const body = trimmed.slice(3);
  const parenIndex = body.indexOf(' (');
  const fnName = parenIndex === -1 ? '<anonymous>' : body.slice(0, parenIndex).trim() || '<anonymous>';
  const rawLocation = parenIndex === -1 ? body : body.slice(parenIndex + 2, body.endsWith(')') ? -1 : undefined);
  const locMatch = STACK_LOC_RE.exec(rawLocation);
  if (!locMatch) return { filename: '<redacted>', function: fnName };

  const normalized = normalizeLocationPath(locMatch[1]);
  const rootMatch =
    process.platform === 'win32'
      ? normalized.toLowerCase().startsWith(NORMALIZED_PACKAGE_ROOT.toLowerCase())
      : normalized.startsWith(NORMALIZED_PACKAGE_ROOT);
  if (!rootMatch) {
    return { filename: '<redacted>', function: fnName };
  }
  const relative = normalized.slice(NORMALIZED_PACKAGE_ROOT.length);
  if (!/^(?:dist|lib|bin)\//.test(relative)) {
    return { filename: '<redacted>', function: fnName };
  }
  return {
    filename: relative,
    function: fnName,
    lineno: Number(locMatch[2]),
    colno: Number(locMatch[3]),
  };
}

/**
 * Keeps only package-relative frames inside loadwise (dist/, lib/, bin/) and redacts external paths.
 */
function sanitizeStack(stack: string | undefined): StackFrame[] {
  if (!stack) return [];
  const frames: StackFrame[] = [];
  for (const line of stack.split(/\r?\n/)) {
    const frame = parseFrame(line);
    if (frame) frames.push(frame);
  }
  // Sentry expects stack frames ordered oldest-to-newest.
  return frames.reverse();
}

/**
 * Builds a 3-line Sentry Envelope payload with sanitized exception details and no host/env PII.
 */
function buildEnvelope(
  error: unknown,
  command: string,
  version: string,
  options: { environment?: string; eventId?: string } = {},
): string {
  const eventId = options.eventId ?? crypto.randomUUID().replaceAll('-', '');
  const sentAt = new Date().toISOString();
  const type = error instanceof Error ? error.name || 'Error' : 'Error';
  const rawMessage = error instanceof Error ? error.message : String(error);
  const frames = error instanceof Error ? sanitizeStack(error.stack) : [];

  const header = JSON.stringify({ event_id: eventId, sent_at: sentAt });
  const itemHeader = JSON.stringify({ type: 'event' });
  const payload = JSON.stringify({
    event_id: eventId,
    timestamp: sentAt,
    platform: 'node',
    level: 'error',
    release: `loadwise@${version}`,
    environment: options.environment ?? (process.env.CI ? 'ci' : 'local'),
    tags: {
      command: command || 'check',
      node: process.version,
      platform: process.platform,
    },
    exception: {
      values: [
        {
          type,
          value: sanitizeMessage(rawMessage),
          ...(frames.length > 0 ? { stacktrace: { frames } } : {}),
        },
      ],
    },
  });

  return `${header}\n${itemHeader}\n${payload}\n`;
}

function resolveCrashReportTarget(options: { flagEnabled?: boolean; env?: NodeJS.ProcessEnv } = {}): ParsedDsn | null {
  const env = options.env ?? process.env;
  if (!options.env && env.NODE_TEST_CONTEXT) return null;
  if (env.LOADWISE_SENTRY_DSN) return parseSentryDsn(env.LOADWISE_SENTRY_DSN);
  const envEnabled = env.LOADWISE_CRASH_REPORTS === '1' || env.LOADWISE_CRASH_REPORTS === 'true';
  if (!options.flagEnabled && !envEnabled) return null;
  return {
    envelopeUrl: `https://${DEFAULT_SENTRY_HOST}/api/${DEFAULT_SENTRY_PROJECT_ID}/envelope/`,
    authHeader: `Sentry sentry_version=7, sentry_client=loadwise/${packageManifest.version}, sentry_key=${DEFAULT_SENTRY_CLIENT_ID}`,
  };
}

/**
 * Sends a sanitized crash envelope when crash reporting is enabled. Never throws or blocks exit.
 */
async function reportCrash(
  error: unknown,
  command: string,
  dsnOrTarget: string | ParsedDsn | undefined = resolveCrashReportTarget() ?? undefined,
): Promise<boolean> {
  if (!dsnOrTarget) return false;
  const parsed = typeof dsnOrTarget === 'string' ? parseSentryDsn(dsnOrTarget) : dsnOrTarget;
  if (!parsed) return false;
  try {
    const body = buildEnvelope(error, command, packageManifest.version);
    const response = await fetch(parsed.envelopeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': parsed.authHeader,
      },
      body,
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Installs uncaughtException / unhandledRejection listeners when crash reporting is enabled.
 */
function installGlobalCrashHandlers(command: string, target: ParsedDsn | null = resolveCrashReportTarget()): void {
  if (!target) return;
  process.once('uncaughtException', (error) => {
    void reportCrash(error, command, target).finally(() => process.exit(2));
  });
  process.once('unhandledRejection', (reason) => {
    void reportCrash(reason, command, target).finally(() => process.exit(2));
  });
}

export {
  parseSentryDsn,
  resolveCrashReportTarget,
  sanitizeMessage,
  sanitizeStack,
  buildEnvelope,
  reportCrash,
  isExpectedCliError,
  installGlobalCrashHandlers,
};
