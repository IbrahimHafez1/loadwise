import { ts } from '../performance/engine/compiler.js';
import {
  forEachExecutedNode,
  isUnshadowedGlobal,
  staticMemberName,
  unwrapExpression,
} from '../shared/analysis/ast-semantics.js';
import { testPathKind } from '../shared/analysis/execution-context.js';
import { moduleExport } from './child-process.js';
import {
  findingAt,
  insideNestedFunction,
  isIntervalCall,
  isUsingDeclaration,
  outermostWrapper,
  referenceKind,
  referencesTo,
} from './resource-leaks.js';
import type {
  AwaitExpression,
  Block,
  CallExpression,
  Expression,
  FunctionExpression,
  ArrowFunction,
  Identifier,
  Node,
  SourceFile,
  VariableDeclaration,
} from 'typescript';
import type { CheckerAdapter, Finding } from '../shared/types.js';

type TestCallback = (ArrowFunction | FunctionExpression) & { body: Block };
type Cleanup = 'kill' | 'close' | 'terminate' | 'clearInterval';

const testNames = new Set(['it', 'test', 'specify', 'fit']);
const testModules = new Set(['test', 'node:test', 'vitest', '@jest/globals', 'mocha', '@playwright/test', 'bun:test']);
const hookNames = new Set(['after', 'afterEach', 'onTestFinished']);
const childProcessMembers = new Set(['spawn', 'fork', 'exec', 'execFile']);
const noHandoffMethods: ReadonlySet<string> = new Set();

function runnerName(expression: Expression, checker: CheckerAdapter): string | undefined {
  if (ts.isIdentifier(expression) && isUnshadowedGlobal(expression, expression.text, checker)) {
    return expression.text;
  }
  const binding = moduleExport(expression, checker);
  if (binding?.module && testModules.has(binding.module)) {
    if (binding.exported === '*' && ts.isIdentifier(expression)) return expression.text;
    return binding.exported;
  }
}

function isTestCallback(node: Expression | undefined): node is TestCallback {
  return node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && ts.isBlock(node.body);
}

function testCallback(call: CallExpression, checker: CheckerAdapter): TestCallback | undefined {
  const callee = unwrapExpression(call.expression);
  const runner =
    ts.isPropertyAccessExpression(callee) && callee.name.text === 'only' ? unwrapExpression(callee.expression) : callee;
  const name = runnerName(runner, checker);
  if (!name || !testNames.has(name)) return;
  const callback = unwrapExpression(call.arguments.at(-1));
  if (isTestCallback(callback)) return callback;
}

function cleanupMethod(declaration: VariableDeclaration, checker: CheckerAdapter): Cleanup | undefined {
  const initializer = unwrapExpression(declaration.initializer);
  if (!initializer || !ts.isIdentifier(declaration.name) || isUsingDeclaration(declaration)) return;
  if (!ts.isNewExpression(initializer) && !ts.isCallExpression(initializer)) return;
  const callee = unwrapExpression(initializer.expression);
  const binding = moduleExport(callee, checker);
  if (ts.isNewExpression(initializer)) {
    if (
      (binding?.module === 'worker_threads' && binding.exported === 'Worker') ||
      isUnshadowedGlobal(callee, 'Worker', checker)
    )
      return 'terminate';
    return;
  }
  if (binding?.module === 'child_process' && childProcessMembers.has(binding.exported ?? '')) return 'kill';
  if ((binding?.module === 'fs' || binding?.module === 'chokidar') && binding.exported === 'watch') return 'close';
  if (isIntervalCall(initializer, checker)) return 'clearInterval';
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'listen') return;
  const receiver = unwrapExpression(callee.expression);
  if (ts.isIdentifier(receiver) && receiver.text === 'app') return 'close';
  if (ts.isCallExpression(receiver)) {
    const factory = moduleExport(receiver.expression, checker);
    if (factory?.module === 'http' && factory.exported === 'createServer') return 'close';
  }
}

function releaseCall(reference: Identifier, method: Cleanup, checker: CheckerAdapter): CallExpression | undefined {
  const receiver = outermostWrapper(reference);
  const access = receiver.parent;
  if (method === 'clearInterval') {
    if (!ts.isCallExpression(access) || access.arguments[0] !== receiver) return;
    const callee = unwrapExpression(access.expression);
    const binding = moduleExport(callee, checker);
    if (
      isUnshadowedGlobal(callee, method, checker) ||
      (binding?.module === 'timers' && binding.exported === method) ||
      (ts.isPropertyAccessExpression(callee) &&
        callee.name.text === method &&
        (isUnshadowedGlobal(callee.expression, 'globalThis', checker) ||
          isUnshadowedGlobal(callee.expression, 'window', checker)))
    )
      return access;
    return;
  }
  if (
    (!ts.isPropertyAccessExpression(access) && !ts.isElementAccessExpression(access)) ||
    access.expression !== receiver ||
    staticMemberName(access) !== method
  )
    return;
  const callee = outermostWrapper(access);
  const call = callee.parent;
  if (ts.isCallExpression(call) && call.expression === callee) return call;
}

function isCleanupHook(call: CallExpression, callback: TestCallback, checker: CheckerAdapter): boolean {
  const callee = unwrapExpression(call.expression);
  if (ts.isPropertyAccessExpression(callee)) {
    const receiver = unwrapExpression(callee.expression);
    const name = runnerName(receiver, checker);
    const context = callback.parameters[0];
    if (ts.isIdentifier(receiver) && context && checker.getSymbolAtLocation(receiver)?.valueDeclaration === context) {
      return callee.name.text === 'after';
    }
    if (name && testNames.has(name)) return hookNames.has(callee.name.text);
  }
  const name = runnerName(callee, checker);
  return name !== undefined && hookNames.has(name);
}

function contains(ancestor: Node, descendant: Node): boolean {
  return ancestor.pos <= descendant.pos && ancestor.end >= descendant.end;
}

function releaseExecution(
  call: CallExpression,
  callback: TestCallback,
  checker: CheckerAdapter,
): { action: CallExpression; protectedBy?: Node } | undefined {
  let protectedBy: Node | undefined;
  for (
    let child: Node = call, parent = child.parent;
    parent && parent !== callback;
    child = parent, parent = parent.parent
  ) {
    if (ts.isTryStatement(parent) && parent.finallyBlock === child) protectedBy = parent;
    if (!ts.isFunctionLike(parent)) continue;
    const argument = outermostWrapper(parent);
    const hook = argument.parent;
    if (
      ts.isCallExpression(hook) &&
      hook.arguments.some((candidate) => candidate === argument) &&
      !insideNestedFunction(hook, callback.body) &&
      isCleanupHook(hook, callback, checker)
    ) {
      return { action: hook };
    }
    return;
  }
  return { action: call, protectedBy };
}

function cleanupAfterAwait(
  declaration: VariableDeclaration,
  method: Cleanup,
  callback: TestCallback,
  awaits: readonly AwaitExpression[],
  checker: CheckerAdapter,
): CallExpression | undefined {
  const firstAwait = awaits.find((awaited) => awaited.pos >= declaration.end);
  if (!firstAwait) return;
  const methods = new Set([method]);
  let late: CallExpression | undefined;
  for (const reference of referencesTo(declaration, callback.body, checker)) {
    const call = releaseCall(reference, method, checker);
    if (!call) {
      if (referenceKind(reference, callback.body, methods, noHandoffMethods) === 'handoff') return;
      continue;
    }
    const release = releaseExecution(call, callback, checker);
    if (!release) continue;
    if (release.action.end <= firstAwait.end || (release.protectedBy && contains(release.protectedBy, firstAwait)))
      return;
    late ??= release.action;
  }
  return late;
}

function checkTestCleanupAfterAwait(sourceFile: SourceFile, file: string, checker: CheckerAdapter): Finding[] {
  const kind = testPathKind(file);
  if (kind !== 'test-file' && kind !== 'test-directory' && kind !== 'e2e') return [];
  if (!/\bawait\b/.test(sourceFile.text)) return [];
  const findings: Finding[] = [];
  const callbacks = new Set<TestCallback>();
  const scanContainers: Node[] = [sourceFile];
  // A describe callback holds tests but does not execute their bodies.
  for (let container = scanContainers.pop(); container; container = scanContainers.pop()) {
    ts.forEachChild(container, (child) => {
      scanContainers.push(child);
    });
    if (!ts.isCallExpression(container)) continue;
    const callback = testCallback(container, checker);
    if (callback) callbacks.add(callback);
  }
  for (const callback of callbacks) {
    const awaits: AwaitExpression[] = [];
    const declarations: VariableDeclaration[] = [];
    forEachExecutedNode(callback.body, (node) => {
      if (insideNestedFunction(node, callback.body)) return;
      if (ts.isAwaitExpression(node)) awaits.push(node);
      if (ts.isVariableDeclaration(node)) declarations.push(node);
    });
    for (const declaration of declarations) {
      const method = cleanupMethod(declaration, checker);
      if (!method) continue;
      const cleanup = cleanupAfterAwait(declaration, method, callback, awaits, checker);
      if (!cleanup) continue;
      findings.push(
        findingAt(
          sourceFile,
          file,
          cleanup,
          'test-cleanup-after-await',
          `The test only cleans up \`${declaration.name.getText(sourceFile)}\` after an await. A rejection can leave it running. Register cleanup before awaiting or use a finally block.`,
        ),
      );
    }
  }
  return findings;
}

export { checkTestCleanupAfterAwait };
