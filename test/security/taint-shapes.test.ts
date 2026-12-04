// Taint through array appends, getters and closures: each shape carries request data, and a
// sanitized or constant value in the same shape stays clean.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withContext, sinkArgument, stubs } from './helpers.js';
import type { SourceFile } from 'typescript';
import type { SecurityRuleContext, SinkKind } from '../../lib/shared/types.js';

const sinkDeclaration = 'declare function sink(value: unknown): void;';
const cleanDeclaration = 'declare function clean(value: unknown): string;';

function traced(source: string, sinkKind: SinkKind = 'shell') {
  return withContext(source, stubs.express, (context: SecurityRuleContext, sourceFile: SourceFile) =>
    context.taint.trace(sinkArgument(sourceFile), sinkKind),
  );
}

function route(body: string, preamble = '') {
  return [
    "import express from 'express';",
    sinkDeclaration,
    cleanDeclaration,
    preamble,
    'const app = express();',
    `app.get('/items', (req, res) => { ${body} });`,
  ].join('\n');
}

function assertTraced(source: string, hops = 0) {
  const result = traced(source);
  assert.ok(result, 'expected a trace');
  assert.equal(result.label, 'req.query.id');
  assert.equal(result.hops, hops);
}

test('elements pushed in a loop taint the joined array', () => {
  assertTraced(
    route(
      "const parts: string[] = []; for (const token of String(req.query.id).split(',')) { parts.push(token); } sink('echo ' + parts.join(','));",
    ),
  );
  assertTraced(
    route(
      "const pending = String(req.query.id).split(','); const collected: string[] = []; while (pending.length) { collected.push(pending.shift() ?? ''); } sink(collected.join(','));",
    ),
  );
  assertTraced(route("let parts: string[] = []; parts.unshift(String(req.query.id)); sink(parts.join(' '));"));
});

test('a sanitized, constant or later push leaves the array clean', () => {
  const sanitized = route(
    "const parts: string[] = []; for (const token of String(req.query.id).split(',')) { parts.push(clean(token)); } sink(parts.join(','));",
  );
  assert.equal(traced(sanitized), undefined);
  assert.equal(traced(route("const parts = ['ls']; parts.push('-la'); sink(parts.join(' '));")), undefined);
  const afterUse = route("const parts: string[] = []; sink(parts.join(' ')); parts.push(String(req.query.id));");
  assert.equal(traced(afterUse), undefined);
  const otherArray = route(
    "const parts: string[] = []; const values: string[] = []; values.push(String(req.query.id)); parts.push('?'); sink(parts.join(','));",
  );
  assert.equal(traced(otherArray), undefined);
});

test('an object literal getter returns its captured request data', () => {
  assertTraced(
    route("const input = req.query.id || ''; const payload = { get value() { return input; } }; sink(payload.value);"),
  );
  const sanitized = route(
    "const input = req.query.id || ''; const payload = { get value() { return clean(input); } }; sink(payload.value);",
  );
  assert.equal(traced(sanitized), undefined);
  assert.equal(traced(route("const payload = { get value() { return 'ls'; } }; sink(payload.value);")), undefined);
});

test('a class getter and field read the constructor argument of an instance created in view', () => {
  const box =
    'class Box { constructor(private input: string, readonly fixed: string) {} get value() { return this.input.trim(); } get safe() { return clean(this.input); } }';
  assertTraced(route("const box = new Box(String(req.query.id), 'ls'); sink(box.value);", box));
  assertTraced(route("sink(new Box(String(req.query.id), 'ls').input);", box));
  assert.equal(traced(route("const box = new Box(String(req.query.id), 'ls'); sink(box.safe);", box)), undefined);
  assert.equal(traced(route("const box = new Box('ls', String(req.query.id)); sink(box.value);", box)), undefined);
  assert.equal(traced(route("const box = new Box(String(req.query.id), 'ls'); sink(box.fixed);", box)), undefined);
  const assigned =
    'class Holder { input: string; constructor(raw: string) { this.input = raw; this.input = clean(this.input); } get value() { return this.input; } }';
  assert.equal(
    traced(route('const holder = new Holder(String(req.query.id)); sink(holder.value);', assigned)),
    undefined,
  );
  const raw =
    'class Holder { input: string; constructor(raw: string) { this.input = raw; } get value() { return this.input; } }';
  assertTraced(route('const holder = new Holder(String(req.query.id)); sink(holder.value);', raw), 1);
  const rewritten =
    'class Holder { input: string; constructor(raw: string) { this.input = raw; } reset() { this.input = "ls"; } get value() { return this.input; } }';
  assert.equal(
    traced(route('const holder = new Holder(String(req.query.id)); sink(holder.value);', rewritten)),
    undefined,
  );
});

test('a closure returns what it captured from the call that created it', () => {
  const capture = 'const capture = (value: string) => (): string => String(value).trim();';
  assertTraced(route('const read = capture(String(req.query.id)); const data = read(); sink(data);', capture));
  assertTraced(route('sink(capture(String(req.query.id))());', capture));
  assert.equal(
    traced(route("capture(String(req.query.id)); const read = capture('ls'); sink(read());", capture)),
    undefined,
  );
  const sanitizing = 'const capture = (value: string) => (): string => clean(value);';
  assert.equal(traced(route('const read = capture(String(req.query.id)); sink(read());', sanitizing)), undefined);
});

test('a closure that calls a sink with a captured request value is traced', () => {
  assertTraced(route('const input = String(req.query.id); const run = () => sink(input); run();'));
  assert.equal(traced(route('const input = clean(req.query.id); const run = () => sink(input); run();')), undefined);
});

test('an append in an uncalled function or before a reset leaves the array clean', () => {
  const unused = route(
    "const parts: string[] = []; function unused() { parts.push(String(req.query.id)); } sink(parts.join(''));",
  );
  assert.equal(traced(unused), undefined);
  const cleared = route(
    "const parts: string[] = []; parts.push(String(req.query.id)); parts.length = 0; sink(parts.join(''));",
  );
  assert.equal(traced(cleared), undefined);
  const spliced = route(
    "const parts: string[] = []; parts.push(String(req.query.id)); parts.splice(0); sink(parts.join(''));",
  );
  assert.equal(traced(spliced), undefined);
  assertTraced(
    route(
      "const parts: string[] = []; parts.length = 0; const input = String(req.query.id); ['a'].forEach(() => parts.push(input)); sink(parts.join(','));",
    ),
  );
});

test('a field write in a nested class, a deferred arrow or before an overwrite leaves the field clean', () => {
  const nested =
    "class Box { value = 'ls'; constructor(raw: string) { class Inner { value = ''; constructor() { this.value = raw; } } } }";
  assert.equal(traced(route('sink(new Box(String(req.query.id)).value);', nested)), undefined);
  const deferred =
    "class Box { value = 'ls'; update: () => void; constructor(raw: string) { this.update = () => { this.value = raw; }; } }";
  assert.equal(traced(route('sink(new Box(String(req.query.id)).value);', deferred)), undefined);
  const overwritten =
    "class Box { value: string; constructor(raw: string, flag: boolean) { this.value = raw; this.value = 'ls'; if (flag) this.value = 'pwd'; } }";
  assert.equal(traced(route('sink(new Box(String(req.query.id), true).value);', overwritten)), undefined);
  const conditional =
    "class Box { value: string; constructor(raw: string, flag: boolean) { this.value = 'ls'; if (flag) this.value = raw; } }";
  assertTraced(route('sink(new Box(String(req.query.id), true).value);', conditional), 1);
});

test('a field written or escaped outside the class leaves the instance untraced', () => {
  const box = 'class Box { constructor(public value: string) {} }';
  assertTraced(route('const box = new Box(String(req.query.id)); sink(box.value);', box));
  const written = route("const box = new Box(String(req.query.id)); box.value = 'ls'; sink(box.value);", box);
  assert.equal(traced(written), undefined);
  const destructured = route("const box = new Box(String(req.query.id)); [box.value] = ['ls']; sink(box.value);", box);
  assert.equal(traced(destructured), undefined);
  const escaped = route(
    'const box = new Box(String(req.query.id)); reset(box); sink(box.value);',
    `${box} declare function reset(target: Box): void;`,
  );
  assert.equal(traced(escaped), undefined);
});

test('a constructor field read by a closure resolves through the call that created it', () => {
  const capture =
    'class Box { value: string; constructor(value: string) { this.value = value; } } function capture(input: string) { const box = new Box(input); return () => box.value; }';
  assert.equal(
    traced(route("const safe = capture('fixed'); const other = capture(String(req.query.id)); sink(safe());", capture)),
    undefined,
  );
  assertTraced(route('const read = capture(String(req.query.id)); sink(read());', capture), 2);
});

// Compares only the label: a failing comparison of the whole result would render its AST nodes,
// whose parent links reach the entire program.
function assertClean(source: string) {
  assert.equal(traced(source)?.label, undefined);
}

// A self-read that re-entered the constructor once recursed until the call stack ran out.
test('a constructor that reads its own field terminates and leaves the field clean', { timeout: 10_000 }, () => {
  assertClean(
    route('sink(new Box().value);', "class Box { value = 'ls'; constructor() { this.value = this.value; } }"),
  );
  const trimmed =
    'class Box { value: string; constructor(raw: string) { this.value = raw; this.value = this.value.trim(); } }';
  assertClean(route('sink(new Box(String(req.query.id)).value);', trimmed));
  const parameterFed = 'class Box { value: string; constructor(raw: string) { this.value = raw; } }';
  assertTraced(route('sink(new Box(String(req.query.id)).value);', parameterFed), 1);
});

test('a compound or update write in a method leaves the constructor field untraced', () => {
  const reset = "class Box { constructor(public value: string) {} reset() { this.value &&= 'ls'; } }";
  assertClean(route('const box = new Box(String(req.query.id)); box.reset(); sink(box.value);', reset));
  const counted = 'class Box { constructor(public value: string) {} bump() { this.value++; } }';
  assertClean(route('const box = new Box(String(req.query.id)); sink(box.value);', counted));
  const unwritten = 'class Box { constructor(public value: string) {} read() { return this.value; } }';
  assertTraced(route('const box = new Box(String(req.query.id)); sink(box.value);', unwritten));
});

test('a push leaves the array literal elements it does not reach clean', () => {
  assertClean(route("const parts: string[] = ['ls']; parts.push(String(req.query.id)); sink(parts[0]);"));
  assertTraced(route("const parts: string[] = ['ls']; parts.push(String(req.query.id)); sink(parts[1]);"));
  assertTraced(route("const parts: string[] = ['ls']; parts.unshift(String(req.query.id)); sink(parts[0]);"));
  assertTraced(route("const parts: string[] = ['ls']; parts.push(String(req.query.id)); sink(parts.join(' '));"));
});
