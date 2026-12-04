// Allowlist guards that pin a value before a sink: a guard on `String(value)` of a proven string, and
// a character-class pattern judged against the syntax of the sink it protects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withContext, sinkArgument, localFiles, stubs } from './helpers.js';
import type { SourceFile } from 'typescript';
import type { SecurityRuleContext, SinkKind } from '../../lib/shared/types.js';

function traced(body: string, sinkKind: SinkKind, files: Record<string, string> = stubs.express, typed = true) {
  const source = [
    "import express from 'express';",
    "import { z } from 'zod';",
    "import Joi from 'joi';",
    'declare function sink(value: unknown): void;',
    'const app = express();',
    `app.post('/x', (req, res) => { ${body} });`,
  ].join('\n');
  const programFiles = { ...files, ...stubs.schemas };
  return withContext(
    source,
    typed ? programFiles : localFiles(programFiles),
    (context: SecurityRuleContext, file: SourceFile) => Boolean(context.taint.trace(sinkArgument(file), sinkKind)),
  );
}

const exit = 'return res.status(400).end();';

test('a guard on String() of a value proven to be a string pins the value through helpers and pipelines', () => {
  for (const declaration of [
    "const data = String(req.body.list).split(',').filter((item) => item.length > 0).join(' ');",
    'function normalize(value: unknown) { return String(value).normalize("NFC"); } const data = normalize(req.body.sort);',
  ]) {
    const body = `${declaration} if (!/^(asc|desc)$/.test(String(data))) ${exit} const processed = data; sink(processed);`;
    assert.equal(traced(body, 'shell'), false, declaration);
    assert.equal(traced(body, 'code'), false, declaration);
  }
});

test('a String() guard stays unproven for an asserted, unchecked or different value', () => {
  for (const body of [
    `const data = req.body.sort as string; if (!/^(asc|desc)$/.test(String(data))) ${exit} sink(data);`,
    `const data = String(req.body.sort); if (!/^(asc|desc)$/.test(String(data))) console.warn(data); sink(data);`,
    `const data = String(req.body.sort); if (!/(asc|desc)/.test(String(data))) ${exit} sink(data);`,
    `const data = String(req.body.sort); const other = String(req.body.other); if (!/^(asc|desc)$/.test(String(other))) ${exit} sink(data);`,
  ]) {
    assert.equal(traced(body, 'shell'), true, body);
  }
});

test('a character class without the sink syntax pins the value for that sink only', () => {
  const shellSafe = String.raw`/^[a-zA-Z0-9_.%]+$/`;
  const ldapSafe = String.raw`/^[a-zA-Z0-9 _.#%\-]+$/`;
  const guarded = (pattern: string) => `const data = req.body.name; if (!${pattern}.test(data)) ${exit} sink(data);`;
  for (const typed of [true, false]) {
    assert.equal(traced(guarded(shellSafe), 'shell', stubs.express, typed), false);
    assert.equal(traced(guarded(ldapSafe), 'ldap', stubs.express, typed), false);
    // A space splits shell arguments; a dot can name another host; `*` and `(` are LDAP filter syntax.
    assert.equal(traced(guarded(ldapSafe), 'shell', stubs.express, typed), true);
    assert.equal(traced(guarded(shellSafe), 'url', stubs.express, typed), true);
    assert.equal(traced(guarded(String.raw`/^[a-z0-9 .*]+$/`), 'ldap', stubs.express, typed), true);
    assert.equal(traced(guarded(String.raw`/^[ -~]+$/`), 'ldap', stubs.express, typed), true);
    // Unanchored, multiline and open-escape patterns match more than the class.
    assert.equal(traced(guarded(String.raw`/[a-z0-9_.]+/`), 'shell', stubs.express, typed), true);
    assert.equal(traced(guarded(String.raw`/^[a-z0-9_.]+$/m`), 'shell', stubs.express, typed), true);
    assert.equal(traced(guarded(String.raw`/^[\S]+$/`), 'shell', stubs.express, typed), true);
  }
});

test('zod and joi patterns without the sink syntax close the parsed value for that sink', () => {
  const zod = (pattern: string) =>
    `const parsed = z.string().regex(${pattern}).safeParse(req.body.name); if (!parsed.success) ${exit} sink(parsed.data);`;
  const joi = (pattern: string) =>
    `const { error, value } = Joi.string().pattern(${pattern}).required().validate(req.body.name); if (error) ${exit} sink(value);`;
  for (const schema of [zod, joi]) {
    assert.equal(traced(schema(String.raw`/^[a-zA-Z0-9 _.#%\-]+$/`), 'ldap'), false);
    assert.equal(traced(schema(String.raw`/^[a-zA-Z0-9_.%]+$/`), 'shell'), false);
    assert.equal(traced(schema(String.raw`/^[a-zA-Z0-9 _.#%\-]+$/`), 'shell'), true);
    assert.equal(traced(schema(String.raw`/^[a-zA-Z0-9 .()]+$/`), 'ldap'), true);
  }
});

test('a closed pattern that admits a sink metacharacter does not pin the value for that sink', () => {
  const guarded = (pattern: string) => `const data = req.body.name; if (!${pattern}.test(data)) ${exit} sink(data);`;
  const zod = (pattern: string) =>
    `const parsed = z.string().regex(${pattern}).safeParse(req.body.name); if (!parsed.success) ${exit} sink(parsed.data);`;
  for (const typed of [true, false]) {
    // `*` is a glob and `()` a subshell in a shell, `*()` filter syntax in LDAP, `()` a call in code.
    for (const [pattern, sinkKinds] of [
      [String.raw`/^[a-z*()]+$/`, ['ldap', 'shell', 'code']],
      [String.raw`/^[a-z]+\*$/`, ['ldap', 'shell']],
      [String.raw`/^(a|b)\(\)$/`, ['ldap', 'shell', 'code']],
    ] as const) {
      for (const sinkKind of sinkKinds)
        assert.equal(traced(guarded(pattern), sinkKind, stubs.express, typed), true, `${pattern} ${sinkKind}`);
      // A SQL identifier check is unchanged.
      assert.equal(traced(guarded(pattern), 'sql', stubs.express, typed), false, pattern);
    }
    assert.equal(traced(zod(String.raw`/^[a-z*()]+$/`), 'ldap', stubs.express, typed), true);
    // Grouping and alternation are pattern syntax, not characters the value can hold.
    for (const sinkKind of ['ldap', 'shell', 'code'] as const)
      assert.equal(traced(guarded('/^(?:asc|desc)$/'), sinkKind, stubs.express, typed), false, sinkKind);
  }
});

test('a lookahead consumes nothing, so only the consuming atoms are judged against the sink syntax', () => {
  const guarded = (pattern: string) => `const data = req.body.name; if (!${pattern}.test(data)) ${exit} sink(data);`;
  for (const typed of [true, false]) {
    for (const sinkKind of ['ldap', 'shell', 'code'] as const) {
      for (const pattern of ['/^(?!root$)[a-z]+$/', '/^(?=[a-z])(?![(])[a-z0-9]+$/'])
        assert.equal(traced(guarded(pattern), sinkKind, stubs.express, typed), false, `${pattern} ${sinkKind}`);
      assert.equal(traced(guarded('/^(?!root$)[a-z()]+$/'), sinkKind, stubs.express, typed), true, sinkKind);
      // A named group is read from its body, like a non-capturing one.
      assert.equal(traced(guarded('/^(?<word>[a-z]+)$/'), sinkKind, stubs.express, typed), false, sinkKind);
      assert.equal(traced(guarded('/^(?<word>[a-z()]+)$/'), sinkKind, stubs.express, typed), true, sinkKind);
    }
  }
});

test('an inverted Joi pattern means "must not match" and does not close the value', () => {
  const joi = (options: string) =>
    `const { error, value } = Joi.string().pattern(/^[0-9.]+$/${options}).validate(req.body.name); if (error) ${exit} sink(value);`;
  assert.equal(traced(joi(''), 'shell'), false);
  assert.equal(traced(joi(", 'digits'"), 'shell'), false);
  assert.equal(traced(joi(', { name: "digits", invert: false }'), 'shell'), false);
  for (const options of [', { invert: true }', ", { 'invert': true }", ', { name: "digits", invert: flag }'])
    assert.equal(traced(joi(options), 'shell'), true, options);
  const zod = `const parsed = z.string().regex(/^[a-z]+$/, { invert: true } as never).safeParse(req.body.name); if (!parsed.success) ${exit} sink(parsed.data);`;
  assert.equal(traced(zod, 'shell'), true);
  // A message held in a `const` is still a message; an unknown options value stays open.
  const named = (declaration: string) =>
    `${declaration} const parsed = z.string().regex(/^[a-z]+$/, message).safeParse(req.body.name); if (!parsed.success) ${exit} sink(parsed.data);`;
  assert.equal(traced(named("const message = 'letters only';"), 'shell'), false);
  assert.equal(traced(named("const message = { message: 'letters only' };"), 'shell'), false);
  assert.equal(traced(named('const message = { invert: true } as never;'), 'shell'), true);
  assert.equal(traced(named('let message: any = flag;'), 'shell'), true);
});
