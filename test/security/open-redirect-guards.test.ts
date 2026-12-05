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

test('a complete relative-path check in a ternary quiets the branch it guards', () => {
  const complete = String.raw`next.startsWith('/') && !next.startsWith('//') && !/[\\\t\r\n]/.test(next)`;
  assertCount(`${setup} const target = ${complete} ? next : '/'; res.redirect(target);`, 0);
  assertCount(`${setup} res.redirect(${complete} ? next : '/');`, 0);
  assertCount(`${setup} res.redirect(${complete} ? '/' : next);`, 1);
  assertCount(
    `${setup} const target = next.startsWith('/') && !next.startsWith('//') ? next : '/'; res.redirect(target);`,
    1,
  );
  assertCount(`${setup} res.redirect(req.query.admin ? next : '/');`, 1);
});

test('a complete check after a conditional target quiets the redirect', () => {
  const target = "const target = req.query.next ? String(req.query.next) : '/';";
  const check = String.raw`if (!target.startsWith('/') || target.startsWith('//') || /[\\\t\r\n]/.test(target)) return res.redirect('/');`;
  assertCount(`${target} ${check} res.redirect(target);`, 0);
  assertCount(
    `${target} if (!['/home', '/account'].includes(target)) return res.redirect('/'); res.redirect(target);`,
    0,
  );
  assertCount(`${target} res.redirect(target);`, 1);
});

test('conditional consts that read each other do not recurse forever', () => {
  assertCount(
    "const first = req.query.a ? second : '/'; const second = req.query.b ? first : String(req.query.next); res.redirect(first);",
    1,
  );
});

test('a complete check on the same request property quiets the redirect, including the rule fix output', () => {
  const next = 'req.query.next';
  const complete = (value: string) =>
    String.raw`${value}.startsWith('/') && !${value}.startsWith('//') && !/[\\\t\r\n]/.test(${value})`;
  const rejects = (value: string) =>
    String.raw`!${value}.startsWith('/') || ${value}.startsWith('//') || /[\\\t\r\n]/.test(${value})`;
  // The text openRedirectFix writes for this target.
  assertCount(`res.redirect((typeof ${next} === 'string' && ${complete(next)} ? ${next} : '/'));`, 0);
  assertCount(`if (${rejects(next)}) return res.redirect('/'); res.redirect(${next});`, 0);
  assertCount(`if (${rejects('req.query.other')}) return res.redirect('/'); res.redirect(${next});`, 1);
  assertCount(
    `if (${rejects(next)}) return res.redirect('/'); req.query.next = req.body.url; res.redirect(${next});`,
    1,
  );
  // `req.query['a.b']` and `req.query.a.b` are different values.
  assertCount(`if (${rejects("req.query['a.b']")}) return res.redirect('/'); res.redirect(req.query.a.b);`, 1);
  // A call that receives `req.query` or `req` may overwrite the checked property.
  for (const call of ['Object.assign(req.query, { next: req.body.url });', 'normalize(req);']) {
    assertCount(
      `if (${rejects(next)}) return res.redirect('/'); ${call} res.redirect(${next});`,
      1,
      'declare function normalize(value: unknown): void;',
    );
  }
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
  const absolute = 'const url = new URL(next);';
  assertCount(`${setup} if (new URL(next).host !== 'app.example.com') return; res.redirect(next);`, 0);
  assertCount(
    `${setup} ${absolute} if ('app.example.com' !== url.host) return res.redirect('/'); res.redirect(next);`,
    0,
  );
  assertCount(
    `${setup} ${parse} if (url.hostname !== 'app.example.com') throw new Error('bad'); res.redirect(url.href);`,
    0,
  );
  assertCount(
    `${setup} ${parse} if (url.origin !== 'https://app.example.com') return; res.redirect(url.toString());`,
    0,
  );
  assertCount(
    `${setup} const { host } = new URL(next); if (host !== 'app.example.com') return; res.redirect(next);`,
    0,
  );
  assertCount(
    `${setup} const { hostname: h } = new URL(next); if (h !== 'app.example.com') return; res.redirect(next);`,
    0,
  );
});

// `new URL('https:evil.com', 'https://app.example.com')` stays on the base host, but the raw value
// leaves it when the browser resolves it against an `http:` page.
test('a host check on a target resolved against a base leaves the raw target contextual', () => {
  for (const check of [
    "if (new URL(next, 'https://app.example.com').host !== 'app.example.com') return;",
    `${parse} if (url.host !== 'app.example.com') return;`,
    "const { host } = new URL(next, 'https://app.example.com'); if (host !== 'app.example.com') return;",
    `${parse} if (!['app.example.com'].includes(url.host)) return;`,
  ]) {
    const body = `${setup} ${check} res.redirect(next);`;
    const { typed, untyped } = lintBothWays(expressRoute(body), stubs.express);
    for (const findings of [typed, untyped]) {
      const redirects = findings.filter((finding) => finding.ruleId === ruleId);
      assert.equal(redirects.length, 1, body);
      assert.match(redirects[0].contextualReason ?? '', /resolving against a base/, body);
    }
  }
});

test('an undefined second argument parses the raw target, a shadowed `undefined` is a base', () => {
  const check = (base: string) => `if (new URL(next, ${base}).host !== 'app.example.com') return; res.redirect(next);`;
  assertCount(`${setup} ${check('undefined')}`, 0);
  assertCount(`${setup} ${check('void 0')}`, 0);
  const shadowed = `${setup} const undefined = 'https://app.example.com'; ${check('undefined')}`;
  const { typed } = lintBothWays(expressRoute(shadowed), stubs.express);
  const [finding] = typed.filter((candidate) => candidate.ruleId === ruleId);
  assert.match(finding?.contextualReason ?? '', /resolving against a base/);
});

test('a redirect with no host check has no base-resolution reason', () => {
  const { typed } = lintBothWays(expressRoute(`${setup} ${parse} res.redirect(next);`), stubs.express);
  const [finding] = typed.filter((candidate) => candidate.ruleId === ruleId);
  assert.ok(finding);
  assert.equal(finding.contextualReason, undefined);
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

const queryBuilder = `function formatTarget({ referrer, label }: { referrer: string; label: string }) {
  const url = new URL(referrer);
  ['tag'].forEach((key) => url.searchParams.set(key, label));
  return url.href;
}`;
const originCheck = `function matchesSite(value: string) {
  if (!value) return false;
  let parsed: URL;
  try { parsed = new URL(value); } catch { return false; }
  const site = new URL('https://app.example.com');
  return parsed.origin === site.origin && parsed.pathname.startsWith(site.pathname);
}`;
const guardedBuilder = `${setup} if (matchesSite(next)) {
  const target = formatTarget({ referrer: next, label: req.query.label });
  return res.redirect(target);
}`;

test('a URL builder preserves the fixed origin proved for its only URL input', () => {
  assertCount(guardedBuilder, 0, `${originCheck}\n${queryBuilder}`);
});

test('a URL builder still needs a matching guard and must preserve the destination', () => {
  const helpers = `${originCheck}\n${queryBuilder}`;
  assertCount(guardedBuilder.replace('matchesSite(next)', 'next'), 1, helpers);
  assertCount(guardedBuilder.replace('matchesSite(next)', 'matchesSite(next) || req.query.preview'), 1, helpers);
  assertCount(guardedBuilder.replace('referrer: next', 'referrer: req.query.returnTo'), 1, helpers);
  assertCount(guardedBuilder, 1, helpers.replace('const url =', 'referrer = label; const url ='));
  assertCount(guardedBuilder, 1, helpers.replace('return url.href;', 'url.hostname = label; return url.href;'));
  assertCount(guardedBuilder, 1, helpers.replace('return url.href;', 'if (label) return label; return url.href;'));
});

test('rewriting a URL input in parameter defaults leaves the finding visible', () => {
  const guardWithDefault = originCheck.replace(
    'value: string)',
    "value: string, initial = (value = 'https://app.example.com'))",
  );
  const formatterWithDefault = queryBuilder.replace(
    'label: string })',
    'label: string }, initial = (referrer = label))',
  );
  assertCount(guardedBuilder, 1, `${guardWithDefault}\n${queryBuilder}`);
  assertCount(guardedBuilder, 1, `${originCheck}\n${formatterWithDefault}`);
});

test('a mutable URL object is not a fixed redirect input', () => {
  const body = guardedBuilder
    .replace(setup, 'const address = new URL(req.query.next as string); const next = address as unknown as string;')
    .replace('const target =', "address.pathname = '/account'; const target =");
  assertCount(body, 1, `${originCheck}\n${queryBuilder}`);
});

test('an unresolved configuration getter leaves the redirect visible for contextual review', () => {
  const check = originCheck.replace("'https://app.example.com'", 'configuration.siteUrl()');
  const helpers = `import configuration from './url-provider';\n${check}\n${queryBuilder}`;
  const files = {
    ...stubs.express,
    'url-provider.ts': `import Urls from 'site-urls';
      import settings from './settings';
      const provider = new Urls({ siteUrl: settings.siteUrl, frozen: true });
      export default provider;`,
  };
  const result = lintBothWays(expressRoute(guardedBuilder, helpers), files);
  for (const findings of [result.typed, result.untyped]) {
    const redirects = findings.filter((finding) => finding.ruleId === ruleId);
    assert.equal(redirects.length, 1);
    assert.match(redirects[0].contextualReason ?? '', /configured URL is the trusted site URL/);
  }
});

test('an ordinary imported getter is not evidence of a configured site origin', () => {
  const check = originCheck.replace("'https://app.example.com'", 'requestContext.siteUrl()');
  const helpers = `import requestContext from './request-context';\n${check}\n${queryBuilder}`;
  const result = lintBothWays(expressRoute(guardedBuilder, helpers), {
    ...stubs.express,
    'request-context.ts': 'export default { siteUrl: () => readCurrentRequest().site };',
  });
  for (const findings of [result.typed, result.untyped]) {
    const redirects = findings.filter((finding) => finding.ruleId === ruleId);
    assert.equal(redirects.length, 1);
    assert.equal(redirects[0].contextualReason, undefined);
  }
});

test('an origin comparison against a request value does not clear a query-building redirect', () => {
  const check = `function matchesSite(value: string, comparator: string) {
    return new URL(value).origin === new URL(comparator).origin;
  }`;
  assertCount(
    guardedBuilder.replace('matchesSite(next)', 'matchesSite(next, req.query.site)'),
    1,
    `${check}\n${queryBuilder}`,
  );
});

test('host guard evidence requires the same value and a trusted comparison', () => {
  assertCount(
    `${setup} const { host } = new URL(next, 'https://app.example.com'); if (host !== req.query.site) return; res.redirect(next);`,
    1,
  );
  assertCount(
    `const choices = req.query; if (new URL(choices.first as string, 'https://app.example.com').host !== 'app.example.com') return; res.redirect(choices.second as string);`,
    1,
  );
});

test('parsed host membership requires an inline literal collection', () => {
  const guarded = `${setup} ${parse} const hosts = ['app.example.com'];`;
  assertCount(`${guarded} if (hosts.includes(url.host)) res.redirect(next);`, 1);
  assertCount(`${setup} ${parse} if (['app.example.com'].includes(url.host)) res.redirect(next);`, 1);
  const absolute = 'const url = new URL(next);';
  assertCount(`${setup} ${absolute} if (['app.example.com'].includes(url.host)) res.redirect(next);`, 0);
  assertCount(`${setup} ${absolute} if (new Set(['app.example.com']).has(url.host)) res.redirect(next);`, 0);
  for (const target of ['url.href', 'url.toString()']) {
    assertCount(`${guarded} if (hosts.includes(url.host)) res.redirect(${target});`, 1);
    assertCount(`${setup} ${parse} if (['app.example.com'].includes(url.host)) res.redirect(${target});`, 0);
    assertCount(`${setup} ${parse} if (new Set(['app.example.com']).has(url.host)) res.redirect(${target});`, 0);
  }
});
