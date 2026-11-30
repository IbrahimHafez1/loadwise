import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
import { lint, withProgram } from '../helpers.js';
import { collectPhase5PerfFindings } from '../../../lib/performance/request/phase5-rules.js';
import { typeFromPackage } from '../../../lib/performance/analysis/package-types.js';
import type { Node, SourceFile } from 'typescript';
import type { Finding, PerformanceRuleContext, ProgramAdapter } from '../../../lib/shared/types.js';
import type { FileMap } from '../../types/project-files.js';

function runPhase5(sourceFile: SourceFile, program: ProgramAdapter): Finding[] {
  const checker = program.getTypeChecker();
  const found: Finding[] = [];
  const context: PerformanceRuleContext = {
    checker,
    program,
    strictNullChecks: true,
    verbatimModuleSyntax: false,
    fireAndForgetNames: new Set(),
    isRepeated: () => false,
    isPackageType: (node: Node, packages: readonly string[], typeNames?: readonly string[]) =>
      typeFromPackage(checker.getTypeAtLocation(node), packages, typeNames),
    report(node: Node, ruleId: string, message: string, contextualReason?: string) {
      const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
      found.push({
        file: sourceFile.fileName,
        line: line + 1,
        column: character + 1,
        ruleId,
        message,
        contextualReason,
      });
    },
  };
  collectPhase5PerfFindings(sourceFile, context);
  return found;
}

function findingsFor(source: string, ruleId: string, files: FileMap = {}, fileName = 'main.ts'): Finding[] {
  const isTsx = fileName.endsWith('.tsx');
  const allFiles: FileMap = fileName === 'main.ts' ? files : { ...files, [fileName]: source };
  const mainSource = fileName === 'main.ts' ? source : '';
  return withProgram(
    mainSource,
    allFiles,
    (program: ProgramAdapter, mainFile: SourceFile) => {
      const target =
        fileName === 'main.ts' ? mainFile : program.getSourceFiles?.().find((sf) => sf.fileName.endsWith(fileName));
      assert.ok(target, `Expected source file ${fileName}`);
      return runPhase5(target, program).filter((f) => f.ruleId === ruleId);
    },
    isTsx ? { jsx: ts.JsxEmit.ReactJSX } : {},
  );
}

const mongooseStub: FileMap = {
  'node_modules/mongoose/index.d.ts': `
    export interface Query<T> {
      lean(): Promise<T>;
      select(fields: string): Query<T>;
      sort(arg: unknown): Query<T>;
      limit(n: number): Query<T>;
      exec(): Promise<T>;
    }
    export interface Doc {
      name: string;
      save(): Promise<this>;
      markModified(path: string): void;
    }
    export interface Model<T> {
      find(filter?: unknown): Query<T[]>;
      findOne(filter?: unknown): Query<T | null>;
      findById(id: unknown): Query<T | null>;
    }
  `,
};

// --- 1. unbounded-promise-all --------------------------------------------------------------------

test('unbounded-promise-all flags Promise.all over mapped array or dynamic iterable', () => {
  const mapped = `async function loadAll(req: { body: { ids: string[] } }, fetchUser: (id: string) => Promise<unknown>) {
    return Promise.all(req.body.ids.map((id) => fetchUser(id)));
  }`;
  assert.equal(findingsFor(mapped, 'unbounded-promise-all').length, 1);

  const dynamicList = `async function run(tasks: Promise<unknown>[]) {
    return Promise.all(tasks);
  }`;
  assert.equal(findingsFor(dynamicList, 'unbounded-promise-all').length, 1);
});

test('unbounded-promise-all stays quiet for small array literals, p-limit, and chunking loops', () => {
  const smallLiteral = `async function loadPair(a: () => Promise<number>, b: () => Promise<string>) {
    return Promise.all([a(), b()]);
  }`;
  assert.equal(findingsFor(smallLiteral, 'unbounded-promise-all').length, 0);

  const withPLimit = `import pLimit from 'p-limit';
  const limit = pLimit(5);
  async function loadAll(ids: string[], fetchUser: (id: string) => Promise<unknown>) {
    return Promise.all(ids.map((id) => limit(() => fetchUser(id))));
  }`;
  assert.equal(findingsFor(withPLimit, 'unbounded-promise-all').length, 0);

  const chunked = `async function loadChunked(ids: string[], fetchUser: (id: string) => Promise<unknown>) {
    for (let i = 0; i < ids.length; i += 10) {
      await Promise.all(ids.slice(i, i + 10).map((id) => fetchUser(id)));
    }
  }`;
  assert.equal(findingsFor(chunked, 'unbounded-promise-all').length, 0);
});

// --- 2. mongoose-missing-lean --------------------------------------------------------------------

test('mongoose-missing-lean flags read queries returned or serialized without .lean()', () => {
  const directReturn = `import type { Model, Doc } from 'mongoose';
  declare const User: Model<Doc>;
  export async function listUsers() {
    return await User.find({ active: true }).select('name');
  }`;
  assert.equal(findingsFor(directReturn, 'mongoose-missing-lean', mongooseStub).length, 1);

  const serialized = `import type { Model, Doc } from 'mongoose';
  declare const User: Model<Doc>;
  export async function getUser(req: { params: { id: string } }, res: { json: (v: unknown) => void }) {
    const user = await User.findById(req.params.id);
    res.json(user);
  }`;
  assert.equal(findingsFor(serialized, 'mongoose-missing-lean', mongooseStub).length, 1);
});

test('mongoose-missing-lean stays quiet with .lean(), document mutation, or Array.find', () => {
  const withLean = `import type { Model, Doc } from 'mongoose';
  declare const User: Model<Doc>;
  export async function listUsers() {
    return await User.find({ active: true }).lean();
  }`;
  assert.equal(findingsFor(withLean, 'mongoose-missing-lean', mongooseStub).length, 0);

  const withSave = `import type { Model, Doc } from 'mongoose';
  declare const User: Model<Doc>;
  export async function updateUser(id: string) {
    const user = await User.findOne({ _id: id });
    if (user) {
      user.name = 'updated';
      await user.save();
    }
    return user;
  }`;
  assert.equal(findingsFor(withSave, 'mongoose-missing-lean', mongooseStub).length, 0);

  const arrayFind = `export function pick(items: { id: string }[], id: string) {
    return items.find((item) => item.id === id);
  }`;
  assert.equal(findingsFor(arrayFind, 'mongoose-missing-lean').length, 0);
});

// --- 3. graphql-n-plus-one-resolver --------------------------------------------------------------

test('graphql-n-plus-one-resolver flags @ResolveField and resolver map field queries without DataLoader', () => {
  const nestResolver = `function ResolveField() { return (_t: unknown, _k: string, _d: PropertyDescriptor) => {}; }
  function Parent() { return (_t: unknown, _k: string, _i: number) => {}; }
  class UserResolver {
    constructor(private prisma: { post: { findMany: (q: unknown) => Promise<unknown[]> } }) {}
    @ResolveField()
    async posts(@Parent() user: { id: string }) {
      return this.prisma.post.findMany({ where: { userId: user.id } });
    }
  }`;
  assert.equal(findingsFor(nestResolver, 'graphql-n-plus-one-resolver').length, 1);

  const mapResolver = `export const resolvers = {
    Post: {
      author: async (post: { authorId: string }, _args: unknown, ctx: { db: { user: { findUnique: (q: unknown) => Promise<unknown> } } }) => {
        return ctx.db.user.findUnique({ where: { id: post.authorId } });
      },
    },
  };`;
  assert.equal(findingsFor(mapResolver, 'graphql-n-plus-one-resolver').length, 1);
});

test('graphql-n-plus-one-resolver stays quiet with DataLoader .load() or root Query resolvers', () => {
  const withDataLoader = `function ResolveField() { return (_t: unknown, _k: string, _d: PropertyDescriptor) => {}; }
  class UserResolver {
    constructor(private postsLoader: { load: (id: string) => Promise<unknown[]> }) {}
    @ResolveField()
    async posts(user: { id: string }) {
      return this.postsLoader.load(user.id);
    }
  }`;
  assert.equal(findingsFor(withDataLoader, 'graphql-n-plus-one-resolver').length, 0);

  const rootQuery = `export const resolvers = {
    Query: {
      users: async (_parent: unknown, _args: unknown, ctx: { db: { user: { findMany: () => Promise<unknown[]> } } }) => {
        return ctx.db.user.findMany();
      },
    },
  };`;
  assert.equal(findingsFor(rootQuery, 'graphql-n-plus-one-resolver').length, 0);
});

// --- 4. react-context-value-recreated ------------------------------------------------------------

test('react-context-value-recreated flags inline object and array literals in Provider value', () => {
  const tsxObj = `declare const AuthContext: { Provider: (props: { value: unknown; children?: unknown }) => unknown };
  export function App({ user, logout }: { user: unknown; logout: () => void }) {
    return <AuthContext.Provider value={{ user, logout }}>hi</AuthContext.Provider>;
  }`;
  assert.equal(findingsFor(tsxObj, 'react-context-value-recreated', {}, 'app.tsx').length, 1);

  const tsxArr = `declare const ThemeContext: { Provider: (props: { value: unknown; children?: unknown }) => unknown };
  export function App({ theme, setTheme }: { theme: string; setTheme: (t: string) => void }) {
    return <ThemeContext.Provider value={[theme, setTheme]}>hi</ThemeContext.Provider>;
  }`;
  assert.equal(findingsFor(tsxArr, 'react-context-value-recreated', {}, 'app.tsx').length, 1);
});

test('react-context-value-recreated stays quiet when value is memoized', () => {
  const memoized = `declare function useMemo<T>(fn: () => T, deps: unknown[]): T;
  declare const AuthContext: { Provider: (props: { value: unknown; children?: unknown }) => unknown };
  export function App({ user, logout }: { user: unknown; logout: () => void }) {
    const value = useMemo(() => ({ user, logout }), [user, logout]);
    return <AuthContext.Provider value={value}>hi</AuthContext.Provider>;
  }`;
  assert.equal(findingsFor(memoized, 'react-context-value-recreated', {}, 'app.tsx').length, 0);
});

// --- 5. node-event-listener-leak -----------------------------------------------------------------

test('node-event-listener-leak flags uncleaned listeners in handlers, loops, and hooks', () => {
  const inHandler = `declare const eventBus: { on: (ev: string, fn: () => void) => void };
  export function handler(req: unknown, res: { write: (s: string) => void }) {
    eventBus.on('tick', () => res.write('tick'));
  }`;
  assert.equal(findingsFor(inHandler, 'node-event-listener-leak').length, 1);

  const inLoop = `declare const emitter: { addListener: (ev: string, fn: () => void) => void };
  export function attach(items: string[], fn: () => void) {
    for (const item of items) {
      emitter.addListener(item, fn);
    }
  }`;
  assert.equal(findingsFor(inLoop, 'node-event-listener-leak').length, 1);

  const inHook = `declare function useEffect(fn: () => void, deps: unknown[]): void;
  declare const window: { addEventListener: (ev: string, fn: () => void) => void };
  export function Comp(onResize: () => void) {
    useEffect(() => {
      window.addEventListener('resize', onResize);
    }, []);
  }`;
  assert.equal(findingsFor(inHook, 'node-event-listener-leak').length, 1);

  const underscoreRoute = `declare const app: { get: (p: string, fn: (req: unknown, res: { write: (s: string) => void }) => void) => void };
  declare const eventBus: { on: (ev: string, fn: () => void) => void };
  app.get('/events', (_req, res) => {
    eventBus.on('update', () => res.write('ok'));
  });`;
  assert.equal(findingsFor(underscoreRoute, 'node-event-listener-leak').length, 1);
});

test('node-event-listener-leak stays quiet for req/res listeners, cleanup, or { once: true }', () => {
  const reqScoped = `export function handler(req: { on: (ev: string, fn: (c: unknown) => void) => void }, res: unknown) {
    req.on('data', () => {});
  }`;
  assert.equal(findingsFor(reqScoped, 'node-event-listener-leak').length, 0);

  const underscoreReqScoped = `export function handler(_req: { on: (ev: string, fn: () => void) => void }, _res: unknown) {
    _req.on('close', () => {});
  }`;
  assert.equal(findingsFor(underscoreReqScoped, 'node-event-listener-leak').length, 0);

  const withCleanup = `declare function useEffect(fn: () => () => void, deps: unknown[]): void;
  declare const window: {
    addEventListener: (ev: string, fn: () => void) => void;
    removeEventListener: (ev: string, fn: () => void) => void;
  };
  export function Comp(onResize: () => void) {
    useEffect(() => {
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }, []);
  }`;
  assert.equal(findingsFor(withCleanup, 'node-event-listener-leak').length, 0);

  const withOnce = `declare function useEffect(fn: () => void, deps: unknown[]): void;
  declare const window: { addEventListener: (ev: string, fn: () => void, opts?: { once?: boolean }) => void };
  export function Comp(onResize: () => void) {
    useEffect(() => {
      window.addEventListener('resize', onResize, { once: true });
    }, []);
  }`;
  assert.equal(findingsFor(withOnce, 'node-event-listener-leak').length, 0);
});

test('node-event-listener-leak distinguishes fixed registration lists from repeated or mutable lists', () => {
  const setup = `export {};
    declare const emitter: { on(event: string, listener: () => void): void };
    const signals = ['start', 'stop'];`;
  const register = `signals.forEach(signal => emitter.on(signal, () => {}));`;
  const listenerFindings = (source: string, files: FileMap = {}) =>
    lint(source, files).filter((finding) => finding.ruleId === 'node-event-listener-leak');
  assert.equal(listenerFindings(`${setup}\n${register}`).length, 0);
  assert.equal(listenerFindings(`${setup}\nfor (const signal of signals) { emitter.on(signal, () => {}); }`).length, 0);
  assert.equal(listenerFindings(`${setup}\nfor (const task of getTasks()) { ${register} }`).length, 1);
  assert.equal(
    listenerFindings(`${setup}\nexport function addSignal(name: string) { signals.push(name); }\n${register}`).length,
    1,
  );
  assert.equal(listenerFindings(`${setup}\nexport { signals };\n${register}`).length, 1);

  assert.equal(
    listenerFindings(`${setup}\nexport function handler(req: unknown, res: unknown) { ${register} }`).length,
    1,
  );
  assert.equal(listenerFindings(`${setup}\n['ready'].forEach(signal => emitter.on(signal, () => {}));`).length, 0);

  const exposed = `${setup}
    signals.forEach((signal, index, list) => {
      list.push(signal);
      emitter.on(signal, () => {});
    });`;
  assert.equal(listenerFindings(exposed).length, 1);
});

test('node-event-listener-leak keeps findings when a sibling script can mutate a global list', () => {
  const setup = `declare const emitter: { on(event: string, listener: () => void): void };`;
  const list = `const signals = ['start', 'stop'];`;
  const register = `signals.forEach(signal => emitter.on(signal, () => {}));`;
  const scripts = { 'package.json': '{"type":"commonjs"}', 'add-signal.ts': 'signals.push("ready");' };
  const listenerFindings = (source: string) =>
    lint(source, scripts).filter((finding) => finding.ruleId === 'node-event-listener-leak');
  assert.equal(listenerFindings(`${setup} ${list} ${register}`).length, 1);
  assert.equal(listenerFindings(`${setup} { ${list} ${register} }`).length, 0);
});

test('node-event-listener-leak ignores lifecycle hooks cleaned up by a sibling unmount hook in the same composable', () => {
  const source = `declare function onMounted(fn: () => void): void;
  declare function onBeforeUnmount(fn: () => void): void;
  declare const scroller: { addEventListener(e: string, fn: () => void): void; removeEventListener(e: string, fn: () => void): void };
  export function useScroller() {
    const onScroll = () => {};
    onMounted(() => {
      scroller.addEventListener('scroll', onScroll);
    });
    onBeforeUnmount(() => {
      scroller.removeEventListener("scroll", onScroll);
    });
  }`;
  assert.equal(lint(source).filter((finding) => finding.ruleId === 'node-event-listener-leak').length, 0);
  assert.equal(findingsFor(source.replace('"scroll"', '"resize"'), 'node-event-listener-leak').length, 1);

  const unrelatedCleanup = `declare function onMounted(fn: () => void): void;
  declare function onBeforeUnmount(fn: () => void): void;
  declare const scroller: { addEventListener(e: string, fn: () => void): void; removeEventListener(e: string, fn: () => void): void };
  declare const other: { removeEventListener(e: string, fn: () => void): void };
  export function useScroller() {
    const onScroll = () => {};
    onMounted(() => {
      scroller.addEventListener('scroll', onScroll);
    });
    onBeforeUnmount(() => {
      other.removeEventListener('resize', onScroll);
    });
  }`;
  assert.equal(lint(unrelatedCleanup).filter((finding) => finding.ruleId === 'node-event-listener-leak').length, 1);
});

// --- 6. json-stringify-in-loop -------------------------------------------------------------------

test('json-stringify-in-loop flags JSON.stringify inside statement and array loops', () => {
  const forLoop = `export function logAll(items: unknown[], log: (s: string) => void) {
    for (const item of items) {
      log(JSON.stringify(item));
    }
  }`;
  assert.equal(findingsFor(forLoop, 'json-stringify-in-loop').length, 1);

  const mapLoop = `export function serializeAll(items: unknown[], settings: unknown) {
    return items.map(() => (JSON)['stringify'](settings));
  }`;
  assert.equal(lint(mapLoop).filter((finding) => finding.ruleId === 'json-stringify-in-loop').length, 1);
});

test('json-stringify-in-loop ignores per-item mapping, push and write output', () => {
  const source = `export function serializeLabels(
    items: { label: string }[],
    writer: { write: (output: string) => void },
  ) {
    const lines = items.map(({ label }, index) => JSON.stringify({ label, index }));
    for (const { label } of items) {
      lines.push(JSON.stringify(label));
      writer.write(JSON.stringify(label) + '\\n');
    }
    return lines;
  }`;
  assert.equal(lint(source).filter((finding) => finding.ruleId === 'json-stringify-in-loop').length, 0);
});

test('json-stringify-in-loop ignores per-item object/conditional mapping while flagging invariant fields', () => {
  const perItem = `export function formatLogs(logs: { headers: unknown; body: unknown }[]) {
    return logs.map((log) => ({
      headers: JSON.stringify(log.headers),
      body: log.body ? JSON.stringify(log.body) : null,
    }));
  }`;
  assert.equal(lint(perItem).filter((finding) => finding.ruleId === 'json-stringify-in-loop').length, 0);

  const invariant = `export function attachShared(items: { id: string }[], shared: object) {
    return items.map((item) => ({
      id: item.id,
      meta: JSON.stringify(shared),
    }));
  }`;
  assert.equal(lint(invariant).filter((finding) => finding.ruleId === 'json-stringify-in-loop').length, 1);
});

test('json-stringify-in-loop leaves locally shadowed JSON implementations alone', () => {
  const source = `export function recordLabels(JSON: { stringify: (value: string) => void }, labels: string[]) {
    for (const label of labels) JSON.stringify(label);
  }`;
  assert.equal(lint(source).filter((finding) => finding.ruleId === 'json-stringify-in-loop').length, 0);
});

test('json-stringify-in-loop follows immutable item aliases while reporting aliases of invariant values', () => {
  const source = `export function serialize(items: string[], settings: object) {
    const lines: string[] = [];
    for (const item of items) {
      const itemAlias = item;
      const output = itemAlias;
      const shared = settings;
      lines.push(JSON.stringify({ output }));
      lines.push(JSON.stringify(shared));
    }
    return lines;
  }`;
  const findings = lint(source).filter((finding) => finding.ruleId === 'json-stringify-in-loop');
  assert.deepEqual(
    findings.map((finding) => finding.line),
    [8],
  );
});

test('json-stringify-in-loop reports invariant classic for initializers and allows mutable counters', () => {
  const source = `export function serialize(length: number, settings: object) {
    const lines: string[] = [];
    let index = 0;
    for (const shared = settings; index < length; index += 1) {
      lines.push(JSON.stringify(shared));
    }
    for (let counter = 0; counter < length; counter += 1) {
      lines.push(JSON.stringify(counter));
    }
    return lines;
  }`;
  const findings = lint(source).filter((finding) => finding.ruleId === 'json-stringify-in-loop');
  assert.deepEqual(
    findings.map((finding) => finding.line),
    [5],
  );
});

test('json-stringify-in-loop distinguishes one-time initializers from repeated inner and body work', () => {
  const source = `export function serialize(count: number, settings: object, consume: (value: unknown) => void) {
    for (let index = JSON['stringify'](settings).length; index < count; index += 1) consume(index);
    for (let outer = 0; outer < count; outer += 1) {
      for (let inner = JSON['stringify'](settings).length; inner < count; inner += 1) consume(inner);
      consume(JSON['stringify'](settings));
    }
  }`;
  const findings = lint(source).filter((finding) => finding.ruleId === 'json-stringify-in-loop');
  assert.deepEqual(
    findings.map((finding) => finding.line),
    [4, 5],
  );
});

test('json-stringify-in-loop follows assigned items and per-item object aliases', () => {
  const source = `export function serialize(items: { id: string }[], settings: object) {
    const lines: string[] = [];
    let item: { id: string };
    for (item of items) {
      const perItem = { id: item.id, fixed: settings, item };
      const invariant = { settings };
      lines.push(JSON.stringify(item));
      lines.push(JSON.stringify(perItem));
      lines.push(JSON.stringify(invariant));
      lines.push(JSON.stringify(perItem.fixed));
    }
    return lines;
  }`;
  const findings = lint(source).filter((finding) => finding.ruleId === 'json-stringify-in-loop');
  assert.deepEqual(
    findings.map((finding) => finding.line),
    [9, 10],
  );
});

test('json-stringify-in-loop follows only the selected field of a fresh object alias', () => {
  const source = `export function serialize(items: { id: string }[], settings: string) {
    const lines: string[] = [];
    for (const item of items) {
      const selected = { id: item.id, fixed: settings };
      lines.push(JSON.stringify(selected.id));
      const sibling = { id: item.id, fixed: settings };
      lines.push(JSON.stringify(sibling['fixed']));
      const mutated = { id: item.id };
      mutated.id = settings;
      lines.push(JSON.stringify(mutated.id));
      const reordered = { id: item.id };
      lines.push((reordered.id = settings, JSON.stringify(reordered.id)));
    }
    return lines;
  }`;
  const findings = lint(source).filter((finding) => finding.ruleId === 'json-stringify-in-loop');
  assert.deepEqual(
    findings.map((finding) => finding.line),
    [7, 10, 12],
  );
});

test('json-stringify-in-loop treats a const saved only for output as per-item output', () => {
  const source = `export function serialize(items: string[], settings: object, log: (text: string) => void) {
    const lines: string[] = [];
    for (const item of items) {
      const line = JSON.stringify(item);
      lines.push(line + '\\n');
      const shared = JSON.stringify(settings);
      lines.push(shared);
      const reused = JSON.stringify(item);
      lines.push(reused);
      log(reused);
      const logged = JSON.stringify(item);
      log(logged);
      let mutable = JSON.stringify(item);
      lines.push(mutable);
    }
    return lines;
  }`;
  const findings = lint(source).filter((finding) => finding.ruleId === 'json-stringify-in-loop');
  assert.deepEqual(
    findings.map((finding) => finding.line),
    [6, 8, 11, 13],
  );
});

test('json-stringify-in-loop counts the uses of each saved string apart from shadowing names', () => {
  const source = `export function serialize(items: string[], log: (text: string) => void) {
    const lines: string[] = [];
    for (const item of items) {
      const first = JSON.stringify(item);
      const second = JSON.stringify(item);
      const third = JSON.stringify(item);
      lines.push(first);
      lines.push(second);
      log(second);
      lines.push(third);
      {
        const first = item;
        const third = JSON.stringify(item);
        log(first);
        log(third);
      }
    }
    return lines;
  }`;
  const findings = lint(source).filter((finding) => finding.ruleId === 'json-stringify-in-loop');
  assert.deepEqual(
    findings.map((finding) => finding.line),
    [5, 13],
  );
});

test('json-stringify-in-loop ignores a for-of iterable but reports its body and repeated iterables', () => {
  const source = `export function serialize(groups: string[], settings: object, consume: (value: unknown) => void) {
    for (const part of JSON.stringify(settings).split(',')) consume(part);
    for (const part of JSON['stringify'](settings)) consume(part);
    for (const group of groups) {
      for (const part of JSON.stringify(settings)) consume(part + group);
    }
    for (const group of groups) consume(JSON['stringify'](settings) + group);
  }`;
  const findings = lint(source).filter((finding) => finding.ruleId === 'json-stringify-in-loop');
  assert.deepEqual(
    findings.map((finding) => finding.line),
    [5, 7],
  );
});

test('json-stringify-in-loop stays quiet outside loops and in test files', () => {
  const outsideLoop = `export function serializeOnce(items: unknown[]) {
    return JSON.stringify(items);
  }`;
  assert.equal(findingsFor(outsideLoop, 'json-stringify-in-loop').length, 0);

  const inTestFile = `export function logAll(items: unknown[]) {
    return items.map((item) => JSON.stringify(item));
  }`;
  assert.equal(findingsFor(inTestFile, 'json-stringify-in-loop', {}, 'sample.test.ts').length, 0);

  const wrappedReturn = `export function serializeWrapped(items: { body: unknown }[]) {
    return items.map((item) => {
      return (<string>JSON.stringify(item.body))!;
    });
  }`;
  assert.equal(findingsFor(wrappedReturn, 'json-stringify-in-loop').length, 0);
});
