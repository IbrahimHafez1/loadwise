// weak-hash: a request credential hashed with MD5 or SHA-1. Checksums and cache keys of other
// request data, strong algorithms, passwords (weak-password-hash) and cursors stay silent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lintBothWays, stubs } from './helpers.js';
import type { LocatedFinding } from '../types/security.js';

const ruleId = 'weak-hash';

function route(...body: string[]) {
  return [
    "import express from 'express';",
    "import crypto, { createHash } from 'crypto';",
    "import { Readable } from 'stream';",
    'const app = express();',
    "app.get('/me', async (req, res) => {",
    ...body,
    '});',
  ].join('\n');
}

function findingLines(source: string) {
  const { typed, untyped } = lintBothWays(source, stubs.express);
  const lines = (findings: LocatedFinding[]) =>
    findings.filter((finding) => finding.ruleId === ruleId).map((finding) => finding.line);
  assert.deepEqual(lines(untyped), lines(typed));
  return lines(typed);
}

test('request credentials hashed with md5 or sha1 are reported', () => {
  const source = route(
    "const tokenHash = crypto.createHash('md5').update(req.cookies.session_token).digest('hex');",
    "createHash('sha1').update(String(req.headers.authorization)).digest('hex');",
    "const digest = await crypto.subtle.digest('SHA-1', Buffer.from(req.get('x-api-key')));",
    "Readable.from([String(req.cookies.sid)]).pipe(crypto.createHash('md5'));",
    "const ALGORITHM = 'md5';",
    "crypto.createHash(ALGORITHM).update(req.query.token).digest('hex');",
  );
  assert.deepEqual(findingLines(source), [6, 7, 8, 9, 11]);
});

test('Web Crypto digests through the global, globalThis, webcrypto or an imported subtle are reported', () => {
  const source = [
    "import express from 'express';",
    "import { subtle, webcrypto } from 'node:crypto';",
    'const app = express();',
    "app.get('/me', async (req, res) => {",
    "  await globalThis.crypto.subtle.digest('SHA-1', Buffer.from(req.headers.authorization));",
    "  await webcrypto.subtle.digest('SHA-1', Buffer.from(req.headers.authorization));",
    "  await subtle.digest('SHA-1', Buffer.from(req.headers.authorization));",
    '});',
  ].join('\n');
  assert.deepEqual(findingLines(source), [5, 6, 7]);
});

test('a local object with a subtle.digest method is not Web Crypto', () => {
  const source = route(
    'const codec = { subtle: { digest: (_format: string, data: Uint8Array) => data } };',
    "codec.subtle.digest('SHA-1', Buffer.from(req.headers.authorization));",
  );
  assert.deepEqual(findingLines(source), []);
});

test('a local window, self or globalThis object is not the global Web Crypto', () => {
  const source = route(
    'const window = { crypto: { subtle: { digest: (_format: string, data: Uint8Array) => data } } };',
    "window.crypto.subtle.digest('SHA-1', Buffer.from(req.headers.authorization));",
    'const self = { crypto: { subtle: { digest: (_format: string, data: Uint8Array) => data } } };',
    "self.crypto.subtle.digest('SHA-1', Buffer.from(req.headers.authorization));",
  );
  assert.deepEqual(findingLines(source), []);
});

test('checksums, cache keys, strong algorithms, passwords and cursors are silent', () => {
  const source = route(
    "crypto.createHash('md5').update(req.body.content).digest('hex');",
    "crypto.createHash('sha1').update(req.params.id).digest('hex');",
    "crypto.createHash('sha256').update(req.cookies.session_token).digest('hex');",
    "await crypto.subtle.digest('SHA-256', Buffer.from(req.headers.authorization));",
    "const cacheKey = crypto.createHash('md5').update(req.headers.authorization).digest('hex');",
    "crypto.createHash('md5').update(req.body.password).digest('hex');",
    "crypto.createHash('md5').update(req.query.pageToken).digest('hex');",
    "crypto.createHash('md5').update(req.body.csrfToken).digest('hex');",
    "crypto.createHmac('sha1', 'key').update(req.cookies.session_token).digest('hex');",
    "const fixedToken = 'abc'; crypto.createHash('md5').update(fixedToken).digest('hex');",
  );
  assert.deepEqual(findingLines(source), []);
});
