import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lintBothWays, stubs } from './helpers.js';
import type { LocatedFinding } from '../types/security.js';

const ruleId = 'open-redirect';
const setup = 'const next = req.query.next as string;';
const parse = "const url = new URL(next, 'https://app.example.com');";
const separators = String.raw`/[\\\t\r\n]/.test(next)`;

function expressRoute(body: string, preamble = '') {
  return [
    "import express from 'express';",
    preamble,
    'const app = express();',
    `app.get('/login', (req, res) => { ${body} });`,
  ].join('\n');
}

function assertCount(body: string, expected: number, preamble = '') {
  const { typed, untyped } = lintBothWays(expressRoute(body, preamble), stubs.express);
  const count = (list: LocatedFinding[]) => list.filter((finding) => finding.ruleId === ruleId).length;
  assert.equal(count(typed), expected, `typed: ${body}`);
  assert.equal(count(untyped), expected, `untyped: ${body}`);
}

test('a complete relative-path check quiets the redirect as an early return or around it', () => {
  assertCount(
    `${setup} if (!next.startsWith('/') || next.startsWith('//') || ${separators}) return res.redirect('/'); return res.redirect(next);`,
    0,
  );
  assertCount(
    `${setup} if (next.startsWith('/') && !next.startsWith('//') && !${separators}) { res.redirect(next); }`,
    0,
  );
});

test('a relative-path check that lets `/\\` or a tab through stays reported', () => {
  assertCount(`${setup} if (!next.startsWith('/')) return res.redirect('/'); return res.redirect(next);`, 1);
  assertCount(
    `${setup} if (!next.startsWith('/') || next.startsWith('//')) return res.redirect('/'); return res.redirect(next);`,
    1,
  );
  assertCount(
    String.raw`${setup} if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return; res.redirect(next);`,
    1,
  );
});

test('a host comparison on the parsed target quiets the redirect', () => {
  assertCount(
    `${setup} if (new URL(next, 'https://app.example.com').host !== 'app.example.com') return; res.redirect(next);`,
    0,
  );
  assertCount(`${setup} ${parse} if ('app.example.com' !== url.host) return res.redirect('/'); res.redirect(next);`, 0);
  assertCount(
    `${setup} ${parse} if (url.hostname !== 'app.example.com') throw new Error('bad'); res.redirect(url.href);`,
    0,
  );
  assertCount(
    `${setup} ${parse} if (url.origin !== 'https://app.example.com') return; res.redirect(url.toString());`,
    0,
  );
  assertCount(
    `${setup} const { host } = new URL(next, 'https://app.example.com'); if (host !== 'app.example.com') return; res.redirect(next);`,
    0,
  );
  assertCount(
    `${setup} const { hostname: h } = new URL(next, 'https://app.example.com'); if (h !== 'app.example.com') return; res.redirect(next);`,
    0,
  );
});

test('a check of another URL field, or a URL changed after the check, stays reported', () => {
  assertCount(`${setup} ${parse} if (url.pathname !== '/home') return; res.redirect(url.href);`, 1);
  assertCount(
    `${setup} ${parse} if (url.host !== 'app.example.com') return; url.host = req.query.host as string; res.redirect(url.href);`,
    1,
  );
  assertCount(
    `${setup} const { pathname } = new URL(next, 'https://app.example.com'); if (pathname !== '/home') return; res.redirect(next);`,
    1,
  );
  assertCount(
    `${setup} let { host } = new URL(next, 'https://app.example.com'); if (host !== 'app.example.com') return; res.redirect(next);`,
    1,
  );
});

test('a project helper that applies the complete check quiets the redirect', () => {
  const complete = String.raw`p.startsWith('/') && !p.startsWith('//') && !/[\\\t\r\n]/.test(p)`;
  assertCount(
    `${setup} if (!safePath(next)) return res.redirect('/'); return res.redirect(next);`,
    0,
    `function safePath(p: string) { return ${complete}; }`,
  );
  assertCount(
    `${setup} return res.redirect(safePath(next));`,
    0,
    `function safePath(p: string) { return ${complete} ? p : '/'; }`,
  );
  assertCount(
    `${setup} return res.redirect(safePath(next));`,
    1,
    "function safePath(p: string) { return p.startsWith('/') && !p.startsWith('//') ? p : '/'; }",
  );
});
