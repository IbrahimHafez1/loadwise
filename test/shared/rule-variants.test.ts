import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import ts from 'typescript';
import type { CallExpression, Expression, Node, Program, SourceFile, TypeChecker } from 'typescript';
import { checkPoolTimeout } from '../../lib/reliability/pool-timeout.js';
import { checkUncaughtException } from '../../lib/reliability/uncaught-exception.js';
import { checkSwitchExhaustive } from '../../lib/reliability/switch-exhaustive.js';
import { checkChildProcesses } from '../../lib/reliability/child-process.js';
import { checkErrorValues } from '../../lib/reliability/error-values.js';
import { checkReactBugs } from '../../lib/reliability/react-bugs.js';
import { createAnalyzer } from '../../lib/security/analyze.js';
import { checks as exposureChecks } from '../../lib/security/exposure/index.js';
import * as frontend from '../../lib/security/exposure/frontend-security.js';
import { applyTransform, bindingView, runRuleVariants, testRuleVariants, withVariantProgram } from './rule-variants.js';
import type { CompilerOptions } from 'typescript';
import type { RuleVariantSpec, TransformId, VariantFinding, VariantRunner } from '../types/rule-variants.js';

// The same known gap for several variants, as the `todo` map of a rule entry.
function todos(labels: readonly string[], gap: string): Record<string, string> {
  return Object.fromEntries(labels.map((label) => [label, `${gap}; tracked: C2 migration`]));
}

// --- (a) The harness on toy rules: each injected bug is caught by its transform and no other. ---

function toyLine(node: Node): VariantFinding {
  const sourceFile = node.getSourceFile();
  return { ruleId: '', line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1 };
}

function walk(node: Node, visit: (node: Node) => void, enterFunctions = true): void {
  ts.forEachChild(node, (child) => {
    visit(child);
    if (enterFunctions || !ts.isFunctionLike(child)) walk(child, visit, enterFunctions);
  });
}

function moduleOf(node: Node): string | undefined {
  for (let current: Node | undefined = node; current; current = current.parent) {
    if (ts.isImportDeclaration(current) && ts.isStringLiteral(current.moduleSpecifier))
      return current.moduleSpecifier.text;
  }
}

function requiredModule(expression: Expression | undefined): string | undefined {
  if (!expression || !ts.isCallExpression(expression)) return;
  const [argument] = expression.arguments;
  const isRequire = ts.isIdentifier(expression.expression) && expression.expression.text === 'require';
  return isRequire && argument && ts.isStringLiteral(argument) ? argument.text : undefined;
}

// `toy-imported-call`: a call of `run` from 'toy-lib' whose options do not set `safe: true`.
function toyImportedCall(bugs: ReadonlySet<TransformId>): VariantRunner {
  return (source) => {
    const { sourceFile, checker } = bindingView(source);
    const unwrap = (node: Expression) => (bugs.has('T1') ? node : ts.skipOuterExpressions(node));
    const declarationOf = (node: Expression) =>
      ts.isIdentifier(node) ? checker.getSymbolAtLocation(node)?.declarations?.[0] : undefined;
    const isRun = (callee: Expression): boolean => {
      const declaration = declarationOf(callee);
      if (declaration && ts.isImportSpecifier(declaration)) {
        const imported = bugs.has('T2') ? declaration.name : (declaration.propertyName ?? declaration.name);
        return imported.text === 'run' && moduleOf(declaration) === 'toy-lib';
      }
      if (declaration && ts.isBindingElement(declaration) && !bugs.has('T7')) {
        const imported = declaration.propertyName ?? declaration.name;
        const holder = declaration.parent.parent;
        return (
          ts.isIdentifier(imported) &&
          imported.text === 'run' &&
          ts.isVariableDeclaration(holder) &&
          requiredModule(holder.initializer) === 'toy-lib'
        );
      }
      let member: string | undefined;
      if (ts.isPropertyAccessExpression(callee)) member = callee.name.text;
      else if (ts.isElementAccessExpression(callee) && ts.isStringLiteral(callee.argumentExpression) && !bugs.has('T4'))
        member = callee.argumentExpression.text;
      if (member !== 'run' || !(ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)))
        return false;
      const receiver = declarationOf(unwrap(callee.expression));
      if (receiver && ts.isNamespaceImport(receiver)) return moduleOf(receiver) === 'toy-lib';
      return (
        !bugs.has('T7') &&
        receiver !== undefined &&
        ts.isVariableDeclaration(receiver) &&
        requiredModule(receiver.initializer) === 'toy-lib'
      );
    };
    const isSafe = (call: CallExpression) => {
      const [options] = call.arguments;
      if (!options || !ts.isObjectLiteralExpression(options)) return false;
      return options.properties.some((property) => {
        if (!ts.isPropertyAssignment(property)) return false;
        const name = property.name;
        const key = ts.isIdentifier(name) || (!bugs.has('T3') && ts.isStringLiteral(name)) ? name.text : undefined;
        return key === 'safe' && property.initializer.kind === ts.SyntaxKind.TrueKeyword;
      });
    };
    const findings: VariantFinding[] = [];
    walk(sourceFile, (node) => {
      if (ts.isCallExpression(node) && isRun(unwrap(node.expression)) && !isSafe(node))
        findings.push({ ...toyLine(node), ruleId: 'toy-imported-call' });
    });
    return findings;
  };
}

// `toy-handler-exit`: an inline `process.on('uncaughtException', ...)` handler that never exits.
function toyHandlerExit(bugs: ReadonlySet<TransformId>): VariantRunner {
  return (source) => {
    const { sourceFile, checker } = bindingView(source);
    const isProcess = (node: Expression) =>
      ts.isIdentifier(node) &&
      node.text === 'process' &&
      (bugs.has('T6') || !checker.getSymbolAtLocation(node)?.declarations?.length);
    const isProcessCall = (node: Node, method: string): node is CallExpression =>
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === method &&
      isProcess(node.expression.expression);
    const findings: VariantFinding[] = [];
    walk(sourceFile, (node) => {
      if (!isProcessCall(node, 'on')) return;
      const [event, handler] = node.arguments;
      if (!event || !ts.isStringLiteral(event) || event.text !== 'uncaughtException') return;
      if (!handler || !(ts.isArrowFunction(handler) || ts.isFunctionExpression(handler))) return;
      let exits = false;
      walk(handler.body, (inner) => (exits ||= isProcessCall(inner, 'exit')), bugs.has('T5'));
      if (!exits) findings.push({ ...toyLine(node), ruleId: 'toy-handler-exit' });
    });
    return findings;
  };
}

function toyCallSpec(bugs: ReadonlySet<TransformId> = new Set()): RuleVariantSpec {
  return {
    rule: 'toy-imported-call',
    run: toyImportedCall(bugs),
    positives: [
      "import { run } from 'toy-lib';\nrun({ mode: 'fast' });",
      "import * as lib from 'toy-lib';\nlib.run();",
    ],
    negatives: ["import { run } from 'toy-lib';\nrun({ safe: true });", "import { run } from 'other-lib';\nrun();"],
    transforms: ['T1', 'T2', 'T3', 'T4', 'T7'],
    excluded: { T5: 'the toy reads no suppressing statement', T6: 'the toy reads no global' },
  };
}

function toyHandlerSpec(bugs: ReadonlySet<TransformId> = new Set()): RuleVariantSpec {
  const covered = 'covered by toy-imported-call';
  return {
    rule: 'toy-handler-exit',
    run: toyHandlerExit(bugs),
    positives: ["process.on('uncaughtException', (error) => { console.error(error); });"],
    negatives: ["process.on('uncaughtException', () => { process.exit(1); });"],
    transforms: ['T5', 'T6'],
    shadows: ['process'],
    excluded: { T1: covered, T2: covered, T3: covered, T4: covered, T7: covered },
  };
}

function failingTransforms(spec: RuleVariantSpec): string[] {
  const failed = runRuleVariants(spec).filter((outcome) => outcome.status === 'fail');
  return [...new Set(failed.map((outcome) => outcome.transform))].sort();
}

test('rule variants: the correct toy rules keep every variant', () => {
  assert.deepEqual(failingTransforms(toyCallSpec()), []);
  assert.deepEqual(failingTransforms(toyHandlerSpec()), []);
});

test('rule variants: each transform catches its own bug class', () => {
  const callBugs: TransformId[] = ['T1', 'T2', 'T3', 'T4', 'T7'];
  for (const bug of callBugs) assert.deepEqual(failingTransforms(toyCallSpec(new Set([bug]))), [bug], bug);
  const handlerBugs: TransformId[] = ['T5', 'T6'];
  for (const bug of handlerBugs) assert.deepEqual(failingTransforms(toyHandlerSpec(new Set([bug]))), [bug], bug);
});

test('rule variants: a failure prints the original and the transformed source', () => {
  const failure = runRuleVariants(toyCallSpec(new Set(['T2']))).find((outcome) => outcome.status === 'fail');
  assert.ok(failure);
  assert.equal(failure.label, 'T2 positive 0');
  assert.match(failure.detail, /expected 1 finding\(s\), got 0/);
  assert.match(failure.detail, /--- original\nimport \{ run \} from 'toy-lib';/);
  assert.match(failure.detail, /--- T2 \(aliased named imports\)\nimport \{ run as run2 \} from 'toy-lib';\nrun2\(/);
});

test('rule variants: a transform that changes nothing is not applicable, never a silent pass', () => {
  const spec = {
    ...toyCallSpec(),
    positives: ["import { run } from 'toy-lib';\nrun();"],
    negatives: ["import { run } from 'other-lib';\nrun();"],
  };
  const t3 = runRuleVariants(spec).filter((outcome) => outcome.transform === 'T3');
  assert.deepEqual(
    t3.map(({ label, status }) => ({ label, status })),
    [
      { label: 'T3 coverage', status: 'fail' },
      { label: 'T3 positive 0', status: 'not-applicable' },
      { label: 'T3 negative 0', status: 'not-applicable' },
    ],
  );
});

test('rule variants: a fixture whose baseline is wrong fails before any variant runs', () => {
  const spec = { ...toyCallSpec(), negatives: ["import { run } from 'toy-lib';\nrun();"] };
  const outcomes = runRuleVariants(spec);
  assert.equal(outcomes.find((outcome) => outcome.label === 'baseline negative 0')?.status, 'fail');
  assert.ok(!outcomes.some((outcome) => outcome.label.endsWith(' negative 0') && outcome.transform !== 'baseline'));
});

test('rule variants: every transform is either applied or excluded with a reason', () => {
  const { T5: _ignored, ...excluded } = toyCallSpec().excluded;
  assert.throws(() => runRuleVariants({ ...toyCallSpec(), excluded }), /T5 must be either applied or excluded/);
  assert.throws(
    () => runRuleVariants({ ...toyCallSpec(), excluded: { ...excluded, T5: ' ' } }),
    /T5 needs an exclusion reason/,
  );
});

test('rule variants: the transforms keep fixtures readable', () => {
  const cases: [TransformId, string, string][] = [
    ['T1', 'a.b(c);\nnew Pool({});\nx?.y();', '((a).b)(c);\nnew (Pool)({});\nx?.y();'],
    [
      'T2',
      "import { run } from 'm';\nrun({ run });\nexport { run };\nfunction f(run: number) { return run; }",
      "import { run as run2 } from 'm';\nrun2({ run: run2 });\nexport { run2 as run };\nfunction f(run: number) { return run; }",
    ],
    ['T3', 'f({ a: 1, b, c() {}, __proto__: null });', "f({ 'a': 1, 'b': b, 'c'() {}, __proto__: null });"],
    ['T4', 'a.b?.c.d();', "a['b']?.['c']['d']();"],
    [
      'T5',
      "const child = spawn('ls');",
      "const child = spawn('ls'); const loadwiseUnused1 = () => { child.on('error', () => {}); process.exit(1); throw new Error('x'); };",
    ],
    [
      'T7',
      "import d, { a, b as c, type T } from 'm';\nimport * as ns from 'n';\nimport { default as cp } from 'cp';\nimport 'side';",
      "import { type T } from 'm';\nconst d = require('m');\nconst { a, b: c } = require('m');\nconst ns = require('n');\nconst cp = require('cp');\nrequire('side');",
    ],
    ['T7', "import { a } from 'm';\na();", "const { a } = require('m');\na();\nexport {};"],
  ];
  for (const [id, source, expected] of cases) assert.equal(applyTransform(id, source), expected, id);
  assert.equal(
    applyTransform('T6', "'use client';\nprocess.env.X;", 'main.ts', 'process'),
    "'use client';\nconst process = { env: Object.create(null), exitCode: 0, on() {}, once() {}, prependOnceListener() {}, exit() {} };\nprocess.env.X;\nexport {};",
  );
  assert.equal(applyTransform('T6', 'const process = {};\nprocess.env.X;', 'main.ts', 'process'), undefined);
  assert.equal(applyTransform('T6', 'config.process.env;', 'main.ts', 'process'), undefined);
  assert.equal(
    applyTransform('T4', 'import.meta.env.X;\n<Foo.Bar />;', 'view.tsx'),
    "import.meta['env']['X'];\n<Foo.Bar />;",
  );
});

// --- (b) Opt-in table: rules in C2 steps 1 and 3, with fixtures from their existing tests. ---

type CheckOf = (sourceFile: SourceFile, program: Program) => readonly VariantFinding[];

const domOptions: CompilerOptions = { lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], jsx: ts.JsxEmit.Preserve };

function fileRunner(
  check: CheckOf,
  fileName = 'main.ts',
  files: Record<string, string> = {},
  options?: CompilerOptions,
): VariantRunner {
  return (source) =>
    withVariantProgram({ files: { ...files, [fileName]: source }, main: fileName, options }, (program, sourceFile) =>
      check(sourceFile, program),
    );
}

function reliabilityRunner(check: (sourceFile: SourceFile, checker: TypeChecker) => readonly VariantFinding[]) {
  return fileRunner((sourceFile, program) => check(sourceFile, program.getTypeChecker()), 'main.ts', pgPackages);
}

const exposureAnalyzer = createAnalyzer([{ checks: exposureChecks }]);
const frontendAnalyzer = createAnalyzer([
  {
    checks: {
      BinaryExpression: [frontend.checkAssignment],
      CallExpression: [frontend.checkCall],
      JsxAttribute: [frontend.checkJsxAttribute],
      PropertyAssignment: [frontend.checkProperty],
    },
  },
]);

interface SecurityRunnerOptions {
  fileName?: string;
  files?: Record<string, string>;
  /** Count only findings shown by default, as the CLI selects them. */
  firmOnly?: boolean;
}

function securityRunner(
  analyzer: typeof exposureAnalyzer,
  { fileName = 'main.ts', files = {}, firmOnly = false }: SecurityRunnerOptions = {},
): VariantRunner {
  return fileRunner(
    (sourceFile, program) => analyzer(program, sourceFile).filter((finding) => !firmOnly || !finding.contextualReason),
    fileName,
    files,
    domOptions,
  );
}

const pgPackages: Record<string, string> = {
  'node_modules/pg/index.d.ts':
    'export declare class Pool { constructor(config?: object | string); query(sql: string): Promise<unknown>; }\nexport declare class Client { constructor(config?: object | string); }\n',
};
const reactPackages = {
  'node_modules/react/index.d.ts': `
    export declare function useEffect(effect: () => void | (() => void), deps?: unknown[]): void;
    export declare function useState<T>(initial: T): [T, (value: T | ((previous: T) => T)) => void];
  `,
};
const reactTypes = {
  'node_modules/@types/react/index.d.ts':
    'declare global { namespace JSX { interface IntrinsicElements { [name: string]: any } } }\nexport {};',
};
const reactImport = "import { useEffect, useState } from 'react';\n";
const reactHeader = "import * as React from 'react';\n";
const spawnImport = "import { spawn, fork } from 'node:child_process';\n";
const noImports = 'the fixtures import nothing, so there is no import to alias or convert';
const noObjectKeys = 'the rule reads no object-literal key';
const noGlobal = 'the rule detects no global binding';

function reactRunner(fileName = 'view.tsx'): VariantRunner {
  return fileRunner(
    (sourceFile, program) => checkReactBugs(sourceFile, fileName, program.getTypeChecker()),
    fileName,
    reactPackages,
    domOptions,
  );
}

const stateView = (effect: string) =>
  `${reactImport}export function View() {\n  const [items, setItems] = useState<number[]>([]);\n  const [ready, setReady] = useState(false);\n  const [count, setCount] = useState(0);\n  ${effect}\n  return null;\n}`;
const mutationView = (statements: string) =>
  `${reactImport}export function View() {\n  const [items, setItems] = useState<number[]>([]);\n  function add(item: number) {\n    ${statements}\n  }\n  return null;\n}`;

const cookieHandler = (body: string) =>
  `declare const token: string; declare const cookies: any; declare const options: object; declare const base: object;\nexport function login(req: any, res: any) { ${body} }`;

// jsx-javascript-url reads the React version from package.json on disk.
let urlProject: string | undefined;
function urlProjectRoot(): string {
  if (urlProject) return urlProject;
  const outer = fs.mkdtempSync(path.join(os.tmpdir(), 'loadwise-variants-'));
  fs.writeFileSync(path.join(outer, 'package.json'), JSON.stringify({ dependencies: { react: 'latest' } }));
  const app = path.join(outer, 'app');
  fs.mkdirSync(app);
  fs.writeFileSync(
    path.join(app, 'package.json'),
    JSON.stringify({ dependencies: { react: '^18.2.0', 'react-dom': '^18.2.0' } }),
  );
  urlProject = app;
  return app;
}
after(() => {
  if (urlProject) fs.rmSync(path.dirname(urlProject), { recursive: true, force: true });
});

const urlStubs = {
  ...reactTypes,
  'node_modules/next/navigation.d.ts':
    'export declare function useSearchParams(): { get(name: string): string | null };\nexport declare function useRouter(): { push(url: string): void };',
};

function urlRunner(): VariantRunner {
  return (source) =>
    withVariantProgram(
      {
        root: urlProjectRoot(),
        files: { ...urlStubs, 'view.tsx': source },
        main: 'view.tsx',
        options: { ...domOptions, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler },
      },
      (program, sourceFile) => exposureAnalyzer(program, sourceFile).filter((finding) => !finding.contextualReason),
    );
}

const table: RuleVariantSpec[] = [
  {
    rule: 'pool-without-connection-timeout',
    run: reliabilityRunner((sourceFile, checker) => checkPoolTimeout(sourceFile, 'main.ts', checker)),
    positives: [
      "import { Pool } from 'pg';\nexport const pool = new Pool({ max: 10 });",
      "import { Client } from 'pg';\nexport const client = new Client('postgres://localhost/db');",
      "import pg from 'pg';\nexport const pool = new pg.Pool({ connectionString: 'x' });",
      "import { Pool } from 'pg';\nexport const pool = new Pool({ connectionTimeoutMillis: undefined });",
    ],
    negatives: [
      "import { Pool } from 'pg';\nexport const pool = new Pool({ connectionTimeoutMillis: 5000 });",
      "import { Pool } from 'pg';\nconst config = { max: 1 };\nexport const pool = new Pool(config);",
      'class Pool { constructor(public config: object) {} }\nexport const pool = new Pool({ max: 1 });',
      "import { Pool } from 'pg';\nconst connectionTimeoutMillis = 5000;\nexport const pool = new Pool({ connectionTimeoutMillis });",
    ],
    transforms: ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'],
    shadows: ['undefined'],
    excluded: {},
    todo: todos(
      ['T7 positive 0', 'T7 positive 1', 'T7 positive 2', 'T7 positive 3'],
      "`const { Pool } = require('pg')` in a .ts file is untyped and the rule identifies pg only by the resolved constructor signature, so expected 1 finding, got 0 (the same code in .js or .cjs is found)",
    ),
  },
  {
    rule: 'uncaught-exception-continues',
    run: reliabilityRunner((sourceFile, checker) => checkUncaughtException(sourceFile, 'main.ts', checker)),
    positives: [
      "process.on('uncaughtException', (error) => { console.error(error); });",
      "function onCrash(error: Error) { console.error(error); }\nprocess.on('uncaughtException', onCrash);",
      "import proc from 'node:process';\nproc.on('uncaughtException', (error) => { console.error(error); });",
      "const handlers = { crash(error: Error) { console.error(error); } };\nprocess.on('uncaughtException', handlers.crash);",
    ],
    negatives: [
      "process.on('uncaughtException', (error) => { console.error(error); process.exit(1); });",
      "process.on('uncaughtException', (error) => { console.error(error); process.exitCode = 1; });",
      "process.on('uncaughtException', (error) => { const exit = () => process.exit(1); exit(); });",
      "import { exit } from 'node:process';\nprocess.on('uncaughtException', (error) => { console.error(error); exit(1); });",
    ],
    transforms: ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'],
    shadows: ['process'],
    excluded: {},
    todo: todos(
      ['T4 positive 3'],
      "`process['on']('uncaughtException', handlers['crash'])` is not followed through the bracket read to the object-literal method, so expected 1 finding, got 0",
    ),
  },
  {
    rule: 'switch-not-exhaustive',
    run: reliabilityRunner((sourceFile, checker) => checkSwitchExhaustive(sourceFile, 'main.ts', checker)),
    positives: [
      "type Mode = 'a' | 'b' | 'c';\nexport function label(mode: Mode) {\n  switch (mode) {\n    case 'a':\n      return 'A';\n    case 'b':\n      return 'B';\n  }\n}\n",
      "enum Color { Red, Green, Blue }\nexport function hex(color: Color): string {\n  let value: string;\n  switch (color) {\n    case Color.Red:\n      value = 'f00';\n      break;\n    case Color.Green:\n      value = '0f0';\n      break;\n  }\n  return value!;\n}\n",
      "type M = 'a' | 'b';\nexport function f(m: M) { let value: number; switch (m) { case 'a': value = 1; break; } return value; }",
      "type M = 'a' | 'b' | 'c';\nexport function f(m: M) { try { switch (m) { case 'a': return 1; case 'b': return 2; } } finally { console.log(m); } }",
    ],
    negatives: [
      "type M = 'a' | 'b';\nexport function f(m: M) { switch (m) { case 'a': return 1; case 'b': return 2; } }",
      "type M = 'a' | 'b';\nexport function f(m: M, ready: boolean) { let value: number; (() => { value = 0; })(); switch (m) { case 'a': value = 1; break; } return value; }",
      "type M = 'a' | 'b' | 'c';\ndeclare function fail(): never;\nexport function f(m: M) { switch (m) { case 'a': return fail(); case 'b': return fail(); } }",
      "type M = 'a' | 'b';\nexport function f(m: M) { try { switch (m) { case 'a': return 1; } } finally { throw new Error('x'); } }",
    ],
    transforms: ['T1', 'T4', 'T5'],
    excluded: { T2: noImports, T3: noObjectKeys, T6: noGlobal, T7: noImports },
    todo: todos(
      ['T5 positive 0', 'T5 positive 3'],
      'an uncalled arrow declared after the switch hides the fall-through tail although the function still ends there, so expected 1 finding, got 0 (a helper declared at the end of a function body has the same shape)',
    ),
  },
  {
    rule: 'child-process-without-error-listener',
    run: reliabilityRunner((sourceFile, checker) => checkChildProcesses(sourceFile, 'main.ts', checker)),
    positives: [
      `${spawnImport}spawn('ls');`,
      `${spawnImport}const child = spawn('ls');\nchild.on('close', () => {});`,
      "import * as cp from 'child_process';\ncp.spawn('ls');",
      `${spawnImport}const child = fork('worker.js');\nchild.stdout?.on('data', () => {});\nchild.kill();`,
    ],
    negatives: [
      `${spawnImport}const child = spawn('ls');\nchild.on('error', () => {});\nchild.on('close', () => {});`,
      `${spawnImport}spawn('ls').on('error', () => {});`,
      "function spawn(name: string) {}\nspawn('ls');",
      `${spawnImport}const child = spawn('ls');\nregister(child);`,
      `${spawnImport}const child = spawn('ls');\nconst attach = () => child.on('error', onError);\nattach();`,
    ],
    transforms: ['T1', 'T2', 'T4', 'T5', 'T7'],
    excluded: { T3: noObjectKeys, T6: noGlobal },
  },
  {
    rule: 'error-rethrown-without-cause',
    run: reliabilityRunner((sourceFile, checker) => checkErrorValues(sourceFile, 'main.ts', checker)),
    positives: [
      "try { work(); } catch (err) { throw new Error('work failed'); }",
      "try { work(); } catch (err) { throw new globalThis.Error('work failed'); }",
      "try { work(); } catch (e) { throw Error('gave up'); }",
    ],
    negatives: [
      "try { work(); } catch (err) { throw new Error('work failed', { cause: err }); }",
      "try { work(); } catch (err) { logger.error(err); throw new Error('work failed'); }",
      "try { work(); } catch (err) { callbacks.push(() => { throw new Error('later'); }); }",
      "try { work(); } catch (err) { throw new domain.Error('not found'); }",
    ],
    transforms: ['T1', 'T3', 'T4'],
    excluded: {
      T2: noImports,
      T5: 'the rule deliberately reports only a catch block whose single statement is the throw; any added statement reads as translating the failure on purpose',
      T6: 'the global it reads is Error, which the shadow table does not cover',
      T7: noImports,
    },
  },
  {
    rule: 'throw-non-error',
    run: reliabilityRunner((sourceFile, checker) => checkErrorValues(sourceFile, 'main.ts', checker)),
    positives: ["throw 'not found';", "throw { status: 404, message: 'gone' };", 'throw undefined;', 'throw null;'],
    negatives: [
      "throw new Error('failed');",
      'throw error;',
      "throw Object.assign(new Error('x'), { status: 404 });",
      'throw createError({ status: 404 });',
    ],
    transforms: ['T1', 'T3', 'T4', 'T5'],
    excluded: {
      T2: noImports,
      T6: 'the undefined shadow ([]) is itself not an Error, so a shadowed `throw undefined` stays a true positive',
      T7: noImports,
    },
  },
  {
    rule: 'error-logged-without-stack',
    run: reliabilityRunner((sourceFile, checker) => checkErrorValues(sourceFile, 'main.ts', checker)),
    positives: [
      'try { work(); } catch (err) { console.error(err.message); }',
      "try { work(); } catch (err) { logger.error('failed: ' + err.message); }",
      'try { work(); } catch (err) { console.error((err as Error).message); }',
    ],
    negatives: [
      'try { work(); } catch (err) { console.error(err); }',
      'try { work(); } catch (err) { console.error(err.message); throw err; }',
      'try { work(); } catch (err) { console.error(err.message); process.exit(1); }',
      "try { work(); } catch (err) { logger.error({ err }, 'failed'); }",
    ],
    transforms: ['T1', 'T3', 'T4', 'T5'],
    excluded: {
      T2: noImports,
      T6: 'process is a suppressor here (process.exit), so shadowing it rightly turns a negative into a positive',
      T7: noImports,
    },
    todo: {
      ...todos(
        ['T1 positive 0', 'T1 positive 1', 'T1 positive 2'],
        '`((console).error)(err.message)`: the log call is matched only on an unparenthesized property-access callee, so expected 1 finding, got 0',
      ),
      ...todos(
        ['T4 positive 0', 'T4 positive 1', 'T4 positive 2'],
        "`console['error'](err['message'])`: a bracket log method is not a failure log (isFailureLog needs a property access), so expected 1 finding, got 0",
      ),
    },
  },
  {
    rule: 'react-effect-sets-state-every-render',
    fileName: 'view.tsx',
    run: reactRunner(),
    positives: [
      `${reactImport}export function View() {\n  const [items, setItems] = useState<number[]>([]);\n  useEffect(() => {\n    setItems([1, 2]);\n  });\n  return null;\n}`,
      stateView('useEffect(() => { setItems([1]); }, undefined);'),
    ],
    negatives: [
      stateView('useEffect(() => { setCount((previous) => previous + 1); }, []);'),
      stateView('useEffect(() => { setReady(true); });'),
      'function useEffect(callback: () => void) { callback(); }\nexport function View() {\n  const [items, setItems] = [[], (value: unknown) => value];\n  useEffect(() => { setItems([1]); });\n}',
    ],
    transforms: ['T1', 'T2', 'T5', 'T6', 'T7'],
    shadows: ['undefined'],
    excluded: { T3: noObjectKeys, T4: 'the fixtures have no member access' },
  },
  {
    rule: 'react-async-effect-callback',
    fileName: 'view.tsx',
    run: reactRunner(),
    positives: [
      `${reactImport}useEffect(async () => { await fetch('/a'); }, []);`,
      `${reactImport}const load = async () => { await fetch('/a'); };\nuseEffect(load, []);`,
    ],
    negatives: [
      `${reactImport}useEffect(() => { const load = async () => { await fetch('/a'); }; void load(); }, []);`,
      `${reactImport}declare function load(): void;\nuseEffect(load, []);`,
    ],
    transforms: ['T1', 'T2', 'T5', 'T7'],
    excluded: { T3: noObjectKeys, T4: 'the fixtures have no member access', T6: noGlobal },
  },
  {
    rule: 'react-state-mutated-in-place',
    fileName: 'view.tsx',
    run: reactRunner(),
    positives: [
      mutationView('items.push(item); setItems(items);'),
      mutationView('items[0] = item; setItems(items);'),
      mutationView('const alias = items; alias.push(item); setItems(items);'),
    ],
    negatives: [
      mutationView('const next = [...items]; next.push(item); setItems(next);'),
      mutationView('setItems([...items, item]);'),
      mutationView('const helper = () => { items.push(item); }; setItems(items);'),
    ],
    transforms: ['T1', 'T2', 'T4', 'T5', 'T7'],
    excluded: { T3: noObjectKeys, T6: noGlobal },
  },
  {
    rule: 'react-list-missing-key',
    fileName: 'view.tsx',
    run: reactRunner(),
    positives: [
      'export function List({ rows }: { rows: string[] }) {\n  return <ul>{rows.map((row) => <li>{row}</li>)}</ul>;\n}',
      'const renderRow = (row: string) => <li>{row}</li>;\nexport const List = ({ rows }: { rows: string[] }) => <ul>{rows.map(renderRow)}</ul>;',
    ],
    negatives: [
      'export function List({ rows }: { rows: string[] }) {\n  return <ul>{rows.map((row) => <li key={row}>{row}</li>)}</ul>;\n}',
      'export function List({ rows }: { rows: string[] }) {\n  return <ul>{rows.map((row) => <li {...{ key: row }}>{row}</li>)}</ul>;\n}',
      "import { Children } from 'react';\nexport const View = ({ children }: { children: unknown }) => <div>{Children.map(children, (child) => <b>{child}</b>)}</div>;",
    ],
    transforms: ['T1', 'T2', 'T3', 'T4', 'T7'],
    excluded: {
      T5: 'the rule reads no suppressing statement, and statements in the map callback change what it renders',
      T6: noGlobal,
    },
    todo: todos(
      ['T4 positive 0', 'T4 positive 1'],
      "`rows['map']((row) => <li>{row}</li>)`: a bracket map call is not read as a list render, so expected 1 finding, got 0",
    ),
  },
  {
    rule: 'next-server-env-in-client',
    fileName: 'client.ts',
    run: reactRunner('client.ts'),
    positives: [
      "'use client';\nexport const value = process.env.DATABASE_URL;",
      "'use client';\nexport const value = process.env['API_SECRET'];",
      "'use client';\nconst { API_SECRET } = process.env;\nexport {};",
    ],
    negatives: [
      "'use client';\nexport const value = process.env.NEXT_PUBLIC_URL;",
      "'use client';\nexport const value = typeof window === 'undefined' ? process.env.DATABASE_URL : undefined;",
      'export const value = process.env.DATABASE_URL;',
    ],
    transforms: ['T4', 'T5', 'T6'],
    shadows: ['process'],
    excluded: {
      T1: 'the fixtures make no call',
      T2: noImports,
      T3: noObjectKeys,
      T7: noImports,
    },
    todo: todos(
      ['T4 positive 0', 'T4 positive 1', 'T4 positive 2'],
      "`process['env']` is not read as the environment (only the dot form `process.env` is), so expected 1 finding, got 0",
    ),
  },
  {
    rule: 'client-env-secret-exposed',
    run: securityRunner(exposureAnalyzer),
    positives: [
      'export const key = process.env.NEXT_PUBLIC_STRIPE_SECRET_KEY;',
      'export const password = process.env.REACT_APP_ADMIN_PASSWORD;',
      'export const key = import.meta.env.VITE_AWS_SECRET_ACCESS_KEY;',
      "import { PUBLIC_STRIPE_SECRET_KEY } from '$env/static/public';\nexport const key = PUBLIC_STRIPE_SECRET_KEY;",
      "import { env } from '$env/dynamic/public';\nexport const key = env.PUBLIC_DB_PASSWORD;",
    ],
    negatives: [
      'export const key = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;',
      'export const key = process.env.STRIPE_SECRET_KEY;',
      "export const key = process.env['EXPO_PUBLIC_CLIENT_SECRET'];",
      "import { STRIPE_SECRET_KEY } from '$env/static/private';\nexport const key = STRIPE_SECRET_KEY;",
      'const config = { env: { NEXT_PUBLIC_STRIPE_SECRET_KEY: 1 } };\nexport const key = config.env.NEXT_PUBLIC_STRIPE_SECRET_KEY;',
    ],
    transforms: ['T2', 'T3', 'T5', 'T6'],
    shadows: ['process'],
    excluded: {
      T1: 'the fixtures make no call',
      T4: 'bracket reads change what the build inlines: Expo inlines only `process.env.EXPO_PUBLIC_X` and Vite only the dot form of `import.meta.env`, so a bracket rewrite can turn a true positive into a correct negative (#46)',
      T7: "SvelteKit's `$env/*` modules are ESM-only virtual modules that `require` cannot load",
    },
    todo: todos(
      ['T6[process] positive 0', 'T6[process] positive 1'],
      'a local `const process = { env: ... }` still reports: isProcessEnv compares the identifier text `process` instead of its binding, so expected 0 findings, got 1',
    ),
  },
  {
    rule: 'jsx-javascript-url',
    fileName: 'view.tsx',
    run: urlRunner(),
    positives: [
      `${reactHeader}export const View = () => <a href={location.hash.slice(1)}>Go</a>;`,
      `${reactHeader}export const View = () => <form action={decodeURIComponent(window.location.hash.substring(1))} />;`,
      `${reactHeader}import { useSearchParams } from 'next/navigation';\nexport function View() { const params = useSearchParams(); return <a href={params.get('callbackUrl') || '/'}>Back</a>; }`,
      `${reactHeader}const target = new URLSearchParams(location.search).get('next');\nexport const View = () => <a href={target ?? '/'}>Go</a>;`,
    ],
    negatives: [
      `${reactHeader}export const View = () => <a href={location.hash}>Anchor</a>;`,
      `${reactHeader}export const View = ({ url }: { url: string }) => <a href={url}>Go</a>;`,
      `${reactHeader}export const View = () => <a href={encodeURIComponent(location.hash.slice(1))}>Go</a>;`,
      `${reactHeader}export const View = () => <a href={'https://' + location.hash.slice(1)}>Go</a>;`,
    ],
    transforms: ['T1', 'T2', 'T4', 'T5', 'T6', 'T7'],
    shadows: ['location', 'window'],
    excluded: { T3: noObjectKeys },
    todo: todos(
      ['T4 positive 0', 'T4 positive 1', 'T4 positive 2', 'T4 positive 3'],
      "bracket reads of the URL sources (`location['hash']`, `window['location']`, `params['get']`, `['slice']`) are not treated as untrusted (#46), so expected 1 finding, got 0",
    ),
  },
  {
    rule: 'dom-xss-sink',
    run: securityRunner(frontendAnalyzer, {
      firmOnly: true,
      files: {
        'node_modules/dompurify/index.d.ts':
          'declare const DOMPurify: { sanitize(html: string): string }; export default DOMPurify;',
      },
    }),
    positives: [
      'declare const el: HTMLElement;\nel.innerHTML = location.hash;',
      'declare const el: HTMLElement;\nel.insertAdjacentHTML("beforeend", document.referrer);',
      'document.write(document.cookie);',
      "declare const el: HTMLElement;\nel.innerHTML = '<p>' + decodeURIComponent(window.location.search.slice(1)) + '</p>';",
    ],
    negatives: [
      "import DOMPurify from 'dompurify';\ndeclare const el: HTMLElement;\nel.innerHTML = DOMPurify.sanitize(location.hash);",
      'const model = { innerHTML: "" };\nmodel.innerHTML = location.hash;',
      "declare const el: HTMLElement;\nel.innerHTML = '<b>static</b>';",
      'declare const anything: any;\nanything.innerHTML = location.hash;',
    ],
    transforms: ['T1', 'T3', 'T4', 'T5', 'T6', 'T7'],
    shadows: ['location', 'window', 'document'],
    excluded: { T2: 'the existing fixtures import only a default binding (DOMPurify)' },
    todo: todos(
      ['T4 positive 0', 'T4 positive 1', 'T4 positive 2', 'T4 positive 3'],
      "bracket sinks and sources (`el['innerHTML'] =`, `el['insertAdjacentHTML']`, `document['write']`, `location['hash']`) are not recognized, so expected 1 finding, got 0",
    ),
  },
  {
    rule: 'react-dangerously-set-inner-html',
    fileName: 'view.tsx',
    run: securityRunner(frontendAnalyzer, {
      fileName: 'view.tsx',
      firmOnly: true,
      files: {
        ...reactTypes,
        'node_modules/dompurify/index.d.ts':
          'declare const DOMPurify: { sanitize(html: string): string }; export default DOMPurify;',
      },
    }),
    positives: [
      `${reactHeader}export const View = () => <div dangerouslySetInnerHTML={{ __html: location.hash }} />;`,
      `${reactHeader}const __html = location.search;\nexport const View = () => <div dangerouslySetInnerHTML={{ __html }} />;`,
    ],
    negatives: [
      `${reactHeader}import DOMPurify from 'dompurify';\ndeclare const props: { html: string };\nexport const V = () => <div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(props.html) }} />;`,
      `${reactHeader}export const V = () => <div dangerouslySetInnerHTML={{ __html: '<b>x</b>' }} />;`,
      `${reactHeader}declare const props: { data: object };\nexport const V = () => <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(props.data) }} />;`,
    ],
    transforms: ['T1', 'T3', 'T4', 'T5', 'T6', 'T7'],
    shadows: ['location'],
    excluded: { T2: 'the existing fixtures import only default and namespace bindings' },
    todo: todos(
      ['T7 positive 0', 'T7 positive 1'],
      "`const React = require('react')` does not mark the file as React, so the JSX reads as non-React and expected 1 finding, got 0",
    ),
  },
  {
    rule: 'frontend-storage-secret-token',
    run: securityRunner(frontendAnalyzer),
    positives: [
      "declare const value: string;\nlocalStorage.setItem('token', value);",
      "declare const value: string;\nwindow.localStorage.setItem('refresh_token', value);",
      "declare const value: string;\nconst KEY = 'accessToken';\nlocalStorage.setItem(KEY, value);",
    ],
    negatives: [
      "localStorage.setItem('theme', 'token-dark');",
      "declare const value: string;\nlocalStorage.setItem('csrfToken', value);",
      "declare const cache: Map<string, string> & { setItem(key: string, value: string): void };\ncache.setItem('token', 'x');",
    ],
    transforms: ['T1', 'T4', 'T5', 'T6'],
    shadows: ['localStorage', 'window'],
    excluded: { T2: noImports, T3: noObjectKeys, T7: noImports },
    todo: todos(
      ['T4 positive 0', 'T4 positive 1', 'T4 positive 2'],
      "`localStorage['setItem'](...)` is not recognized as a storage write, so expected 1 finding, got 0",
    ),
  },
  {
    rule: 'postmessage-missing-origin-check',
    run: securityRunner(frontendAnalyzer),
    positives: [
      "window.parent.postMessage('ready', '*');",
      "window.addEventListener('message', (event) => { console.log(event.data); });",
      "window.postMessage('x', { targetOrigin: '*' });",
    ],
    negatives: [
      "window.parent.postMessage('ready', 'https://app.example');",
      "window.addEventListener('message', (event) => { if (event.origin !== 'https://a.example') return; console.log(event.data); });",
      "window.addEventListener('message', ({ data, origin }) => { console.log(origin, data); });",
      "self.addEventListener('message', (event) => { console.log(event.data); });",
    ],
    transforms: ['T1', 'T3', 'T4', 'T5', 'T6'],
    shadows: ['window'],
    excluded: { T2: noImports, T7: noImports },
    todo: todos(
      ['T4 positive 0', 'T4 positive 1', 'T4 positive 2'],
      "`window['postMessage'](...)` and `window['addEventListener']('message', ...)` are not recognized, so expected 1 finding, got 0",
    ),
  },
  {
    rule: 'cookie-missing-security-flags',
    run: securityRunner(exposureAnalyzer, { firmOnly: true }),
    positives: [
      cookieHandler("res.cookie('session', token);"),
      cookieHandler("res.cookie('auth', token, { httpOnly: false });"),
      cookieHandler("res.status(200).cookie('jwt', token, { secure: true });"),
      "import session from 'express-session';\ndeclare const app: any;\napp.use(session({ cookie: { secure: false, sameSite: 'lax' } }));",
      "import { serialize } from 'cookie';\ndeclare const token: string;\nserialize('session', token, { path: '/' });",
    ],
    negatives: [
      cookieHandler("res.cookie('session', token, { httpOnly: true, secure: true, sameSite: 'lax' });"),
      cookieHandler("res.cookie('theme', 'dark');"),
      cookieHandler("res.cookie('session', token, { ...base });"),
      "import session from 'express-session';\ndeclare const app: any;\napp.use(session({ secret: 'x', cookie: { httpOnly: true, secure: true, sameSite: 'lax' } }));",
    ],
    transforms: ['T1', 'T2', 'T3', 'T4', 'T5', 'T7'],
    excluded: { T6: noGlobal },
    todo: todos(
      ['T4 positive 0', 'T4 positive 1', 'T4 positive 2'],
      "`res['cookie'](...)` is not a cookie call because literals.ts `methodName` reads only property-access callees, so expected 1 finding, got 0",
    ),
  },
  {
    rule: 'next-image-any-remote-host',
    run: securityRunner(exposureAnalyzer),
    positives: [
      "export default { images: { remotePatterns: [{ protocol: 'https', hostname: '**' }] } };",
      "const nextConfig = { reactStrictMode: true, images: { remotePatterns: [{ hostname: '**' }, { hostname: 'cdn.example.com' }] } };\nexport default nextConfig;",
    ],
    negatives: [
      "export default { images: { remotePatterns: [{ hostname: '**.example.com' }] } };",
      "export const routes = [{ hostname: '**' }];",
      "export default { remotePatterns: [{ hostname: '**' }] };",
    ],
    transforms: ['T3', 'T5'],
    excluded: {
      T1: 'the fixtures make no call',
      T2: noImports,
      T4: 'the fixtures have no member access',
      T6: noGlobal,
      T7: noImports,
    },
  },
];

for (const spec of table) testRuleVariants(spec);
