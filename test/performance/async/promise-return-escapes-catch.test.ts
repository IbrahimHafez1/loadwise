import assert from 'node:assert/strict';
import test from 'node:test';
import { lint } from '../helpers.js';
import { scanWithFixes } from '../site-fix-helpers.js';
import type { Finding } from '../../../lib/shared/types.js';
import { fixOf } from '../../types/finding-fix.js';
import * as ts from 'typescript';

const ruleId = 'promise-return-escapes-catch';
const declarations = `declare function loadValue(): Promise<string>;
declare const pendingValue: PromiseLike<string>;
declare function recoverFailure(): string;
declare function releaseResource(): void;
`;

function reported(source: string) {
  return lint(declarations + source).filter((finding: Finding) => finding.ruleId === ruleId);
}

test('reviewed return await catches the rejection and withholds edits across cleanup boundaries', async (context) => {
  const source = `async function respond(load: () => Promise<string>) {
    try {
      return load();
    } catch {
      return "handled";
    }
  }`;
  const cleanup = `async function cleanup(load: () => Promise<string>, release: () => void) {
    try { return load(); } catch { return "handled"; } finally { release(); }
  }`;
  const findings = scanWithFixes(context, { 'src.ts': source + '\n' + cleanup }).findings.filter(
    (finding) => finding.ruleId === ruleId,
  );
  assert.equal(findings.length, 2);
  assert.equal(fixOf(findings[0]).requiresReview, true);
  assert.equal(findings[1].fix, undefined);
  const [change] = fixOf(findings[0]).changes;
  const fixed = source.replace(change.before, () => change.after);
  const load = (text: string) => new Function(ts.transpile(text) + '\nreturn respond;')();
  const failure = () => Promise.reject(new Error('unavailable'));
  await assert.rejects(load(source)(failure), /unavailable/);
  assert.equal(await load(fixed)(failure), 'handled');
  assert.equal(await load(fixed)(() => Promise.resolve('ok')), 'ok');
  assert.deepEqual(reported(fixed), []);
});

test('returns of standard promises and PromiseLike values can bypass a local catch', () => {
  const findings = reported(`async function load() {
  try {
    return loadValue();
  } catch {
    return recoverFailure();
  }
}
const loadWithCleanup = async () => {
  try {
    try {
      return (pendingValue);
    } finally {
      releaseResource();
    }
  } catch {
    return recoverFailure();
  }
};`);
  assert.deepEqual(
    findings.map(({ line }) => line),
    [7, 15],
  );
  assert.match(findings[0].message, /rejection.+bypass.+catch.*return await/i);
  assert.equal(findings[0].suggestion, undefined);
});

test('a fulfilled Promise.resolve stays quiet but one that adopts another promise is reported', () => {
  const findings = reported(`async function done() {
  try {
    await loadValue();
    return Promise.resolve();
  } catch (error) {
    return Promise.reject(error);
  }
}
async function label() {
  try {
    return Promise.resolve('ready');
  } catch {
    return recoverFailure();
  }
}
async function adopted() {
  try {
    return Promise.resolve(loadValue());
  } catch {
    return recoverFailure();
  }
}`);
  assert.deepEqual(
    findings.map(({ line }) => line),
    [22],
  );
});

test('Promise.resolve on a local Promise binding is not treated as already fulfilled', () => {
  const findings = reported(`async function shadowed() {
  const Promise = { resolve: (label: string) => globalThis.Promise.reject(new Error(label)) };
  try {
    return Promise.resolve('ready');
  } catch {
    return recoverFailure();
  }
}`);
  assert.deepEqual(
    findings.map(({ line }) => line),
    [8],
  );
});

test('Promise.resolve on an alias of the global Promise stays quiet', () => {
  const findings = reported(`const Promise = globalThis.Promise;
async function aliased() {
  try {
    return Promise.resolve('ready');
  } catch {
    return recoverFailure();
  }
}
async function adoptedThroughAlias() {
  try {
    return Promise.resolve(loadValue());
  } catch {
    return recoverFailure();
  }
}`);
  assert.deepEqual(
    findings.map(({ line }) => line),
    [15],
  );
});

test('awaited returns, nonstandard thenables, generators, and returns outside the guarded try stay quiet', () => {
  assert.deepEqual(
    reported(`declare const unrelated: { then(callback: () => void): void };
declare function unknownValue(): any;
async function awaited() {
  try { return (await loadValue()); } catch { return recoverFailure(); }
}
async function syncValue() {
  try { return unrelated; } catch { return recoverFailure(); }
}
async function untyped() {
  try { return unknownValue(); } catch { return recoverFailure(); }
}
async function cleanupOnly() {
  try { return loadValue(); } finally { releaseResource(); }
}
async function catchArm() {
  try { await loadValue(); } catch { return loadValue(); }
}
async function finallyArm() {
  try { await loadValue(); } catch { recoverFailure(); } finally { return loadValue(); }
}
async function nested() {
  try { const callback = async () => { return loadValue(); }; return callback; }
  catch { return recoverFailure(); }
}
async function* generator() {
  try { return loadValue(); } catch { return recoverFailure(); }
}
function synchronous() {
  try { return loadValue(); } catch { return recoverFailure(); }
}
async function noValue() {
  try { return; } catch { return recoverFailure(); }
}`),
    [],
  );
});

test('a retry in the next promise catch is contextual and keeps its original rejection path', (context) => {
  const flow = (fallback: string) => `
    declare function load(key: string): Promise<string>;
    Promise.resolve().then(async () => {
      try { return load("primary"); } catch { return "local fallback"; }
    }).catch(() => { return load("${fallback}"); });
  `;
  const { findings } = scanWithFixes(context, {
    'retry.ts': flow('primary'),
    'other.ts': flow('other'),
    'shadowed.ts': flow('primary').replace('.catch(() =>', '.catch((load: (key: string) => Promise<string>) =>'),
    'rethrow.ts': flow('primary').replace(
      'catch { return "local fallback"; }',
      'catch (error) { console.warn(error); throw error; }',
    ),
    'outer.ts': flow('primary').replace(
      'try { return load("primary"); }',
      'try { try { return load("primary"); } catch (error) { throw error; } }',
    ),
  });
  const matches = findings.filter((finding) => finding.ruleId === ruleId);
  assert.equal(matches.length, 5);
  const rethrow = matches.find((finding) => finding.file?.endsWith('rethrow.ts'));
  assert.equal(rethrow?.contextualReason, undefined);
  assert.equal(rethrow?.fix?.requiresReview, true);
  const outer = matches.find((finding) => finding.file?.endsWith('outer.ts'));
  assert.match(outer?.contextualReason ?? '', /retry/);
  assert.equal(outer?.fix, undefined);
  const shadowed = matches.find((finding) => finding.file?.endsWith('shadowed.ts'));
  assert.equal(shadowed?.fix?.requiresReview, true);
  const retry = matches.find((finding) => finding.file?.endsWith('retry.ts'));
  assert.match(retry?.contextualReason ?? '', /retry/);
  assert.equal(retry?.fix, undefined);
  const other = matches.find((finding) => finding.file?.endsWith('other.ts'));
  assert.equal(other?.fix?.requiresReview, true);
});

test('wrapped retry calls keep the rejection path only when both callbacks share the receiver', (context) => {
  const source = `class Loader {
    load(key: string): Promise<string> { return Promise.reject(key); }
    run() {
      return Promise.resolve().then((async () => {
        try { return this.load('primary'); } catch { return 'fallback'; }
      })).catch((async () => { return (await (this.load("primary"))); }));
    }
  }`;
  const { findings } = scanWithFixes(context, {
    'shared.ts': source,
    'other.ts': source.replace('.catch((async () =>', '.catch((async function (this: Loader)'),
  });
  const matches = findings.filter((finding) => finding.ruleId === ruleId);
  assert.equal(matches.length, 2);
  const shared = matches.find((finding) => finding.file?.endsWith('shared.ts'));
  assert.match(shared?.contextualReason ?? '', /retry/);
  assert.equal(shared?.fix, undefined);
  const other = matches.find((finding) => finding.file?.endsWith('other.ts'));
  assert.equal(other?.contextualReason, undefined);
  assert.equal(other?.fix?.requiresReview, true);
});
