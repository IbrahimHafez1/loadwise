import path from 'node:path';
import { ts } from '../engine/compiler.js';
import { isUnshadowedGlobal, symbolOf } from '../../shared/analysis/ast-semantics.js';
import { classifyExecutionContext } from '../../shared/analysis/execution-context.js';
import { isTempRoot } from '../../shared/project-root.js';
import { walkNodes } from '../../reliability/walk.js';
import { calleeImplementation } from './floating-promises.js';
import type {
  ArrowFunction,
  CallExpression,
  Expression,
  FunctionDeclaration,
  FunctionExpression,
  Node,
  ParameterDeclaration,
  SourceFile,
} from 'typescript';
import type {
  CheckerAdapter,
  PerformanceRuleContext,
  ProgramAdapter,
  SymbolAdapter,
  TypeAdapter,
} from '../../shared/types.js';
import { normalizeSlashes } from '../../shared/system/posix-path.js';
import { parseJsonFile } from '../../shared/system/read-json.js';

type CallbackFunction = ArrowFunction | FunctionExpression;

interface DependencyVersions {
  express?: unknown;
}

interface PackageManifest {
  dependencies?: DependencyVersions;
  devDependencies?: DependencyVersions;
  peerDependencies?: DependencyVersions;
}

const ROUTE_RULE = 'async-route-unhandled-rejection';
const CALLBACK_RULE = 'async-callback-unhandled-rejection';
const ROUTE_MESSAGE =
  'This async Express route handler has no try/catch around its awaits and no `next`, so on Express 4 a rejection never reaches the error middleware: the request hangs until it times out and Node logs an unhandled rejection. Catch the error and pass it to `next(error)`, wrap the handler (for example with express-async-handler), or upgrade to Express 5, which forwards rejections.';
const CALLBACK_MESSAGE =
  'This async callback is given to an emitter, timer or scheduler that ignores the promise it returns, so a rejection inside it is unhandled and, on Node 15 and later, crashes the process. Wrap the awaits in try/catch and log or handle the error.';
const UNKNOWN_EXPRESS_REASON =
  'The Express version could not be read from package.json; Express 5 forwards async rejections to the error middleware, so this only matters on Express 4.';

const ROUTE_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'all', 'use']);
const EMITTER_METHODS = new Set(['on', 'once', 'addListener']);
const TIMER_FUNCTIONS = new Set(['setTimeout', 'setInterval', 'setImmediate']);
const CRON_RECEIVER = /^(?:cron|nodeCron)$/;
const REQUEST_PARAMETER = /^_?req(?:uest)?$/;
const RESPONSE_PARAMETER = /^_?res(?:ponse)?$/;
const ASYNC_ERROR_PACKAGES = /['"]express-async-(?:errors|handler)['"]/;
const FIRST_EXPRESS_MAJOR_FORWARDING_REJECTIONS = 5;
const WORKER_THREADS_MODULE = /['"](?:node:)?worker_threads['"]/;
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies'] as const;

function isAsyncFunctionArgument(node: Node): node is CallbackFunction {
  return (
    (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
    Boolean(node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword))
  );
}

// True when the await sits in a try block (or its catch clause) of a try statement that has a
// catch.
function isCaught(awaitNode: Node, owner: Node): boolean {
  // `await promise.catch(handler)` settles even when the promise rejects.
  if (ts.isAwaitExpression(awaitNode) && isCatchCall(awaitNode.expression)) return true;
  for (let child = awaitNode, parent: Node | undefined = awaitNode.parent; parent && parent !== owner;) {
    if (ts.isTryStatement(parent) && parent.catchClause && child !== parent.finallyBlock) return true;
    child = parent;
    parent = parent.parent;
  }
  return false;
}

function isCatchCall(expression: Expression): boolean {
  const call = ts.skipOuterExpressions(expression);
  return (
    ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === 'catch'
  );
}

function primitiveReturn(type: TypeAdapter): boolean {
  if (type.isUnion()) return !!type.types?.length && type.types.every(primitiveReturn);
  return Boolean(
    type.flags &
    (ts.TypeFlags.StringLike |
      ts.TypeFlags.NumberLike |
      ts.TypeFlags.BooleanLike |
      ts.TypeFlags.BigIntLike |
      ts.TypeFlags.ESSymbolLike |
      ts.TypeFlags.Undefined |
      ts.TypeFlags.Null |
      ts.TypeFlags.Void),
  );
}

function isLiteralPrimitive(node: Expression, checker: CheckerAdapter): boolean {
  return (
    isUnshadowedGlobal(node, 'undefined', checker) ||
    ts.isStringLiteralLike(node) ||
    ts.isNumericLiteral(node) ||
    ts.isBigIntLiteral(node) ||
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword ||
    node.kind === ts.SyntaxKind.NullKeyword
  );
}

function isInertArgument(node: Expression, checker: CheckerAdapter): boolean {
  if (isLiteralPrimitive(node, checker)) return true;
  if (!ts.isIdentifier(node)) return false;
  const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
  return (
    !!declaration &&
    declaration.getSourceFile() === node.getSourceFile() &&
    (ts.isParameter(declaration) ||
      (ts.isVariableDeclaration(declaration) && !!declaration.initializer && declaration.end < node.pos))
  );
}

type HelperContainment = 'contained' | 'declared' | 'unproven';
const helperContainmentByChecker = new WeakMap<CheckerAdapter, WeakMap<FunctionDeclaration, HelperContainment>>();
const assignmentsByChecker = new WeakMap<CheckerAdapter, WeakMap<SourceFile, WeakSet<SymbolAdapter>>>();

function assignedBindings(sourceFile: SourceFile, checker: CheckerAdapter): WeakSet<SymbolAdapter> {
  let byFile = assignmentsByChecker.get(checker);
  if (!byFile) assignmentsByChecker.set(checker, (byFile = new WeakMap()));
  const known = byFile.get(sourceFile);
  if (known) return known;
  const assigned = new WeakSet<SymbolAdapter>();
  walkNodes(sourceFile, (node) => {
    if (!ts.isIdentifier(node) || !ts.isAssignmentTarget(node)) return;
    const symbol = symbolOf(node, checker);
    if (symbol) assigned.add(symbol);
  });
  byFile.set(sourceFile, assigned);
  return assigned;
}

function classifyLocalHelper(helper: FunctionDeclaration, checker: CheckerAdapter): HelperContainment {
  const sourceFile = helper.getSourceFile();
  if (!helper.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword)) return 'unproven';
  if (helper.parameters.some((parameter) => !ts.isIdentifier(parameter.name) || parameter.initializer))
    return 'unproven';
  const [guarded] = helper.body?.statements ?? [];
  if (helper.body?.statements.length !== 1 || !guarded || !ts.isTryStatement(guarded) || guarded.finallyBlock)
    return 'unproven';
  const [fallback] = guarded.catchClause?.block.statements ?? [];
  if (
    !guarded.catchClause ||
    (guarded.catchClause.variableDeclaration && !ts.isIdentifier(guarded.catchClause.variableDeclaration.name)) ||
    guarded.catchClause.block.statements.length !== 1 ||
    !fallback ||
    !ts.isReturnStatement(fallback) ||
    (fallback.expression && !isLiteralPrimitive(ts.skipOuterExpressions(fallback.expression), checker))
  )
    return 'unproven';
  // A function declaration can be reassigned within its scope. Only trust calls to its original binding.
  if (!helper.name) return 'unproven';
  const symbol = checker.getSymbolAtLocation(helper.name);
  if (!symbol || assignedBindings(sourceFile, checker).has(symbol)) return 'unproven';

  let unproven = false;
  let declared = false;
  const declaredReturn = helper.type && checker.getAwaitedType(checker.getTypeAtLocation(helper.type));
  function visit(node: Node): void {
    if (unproven || ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node) && node.expression) {
      const returned = ts.skipOuterExpressions(node.expression);
      if (ts.isAwaitExpression(returned)) return;
      const type = checker.getTypeAtLocation(returned);
      if (primitiveReturn(type)) return;
      if (
        type.flags & ts.TypeFlags.Any &&
        ts.isIdentifier(returned) &&
        declaredReturn &&
        primitiveReturn(declaredReturn)
      )
        declared = true;
      else unproven = true;
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(guarded.tryBlock);
  return unproven ? 'unproven' : declared ? 'declared' : 'contained';
}

function localHelperContainment(expression: Expression, checker: CheckerAdapter): HelperContainment {
  const call = ts.skipOuterExpressions(expression);
  if (
    !ts.isCallExpression(call) ||
    !ts.isIdentifier(call.expression) ||
    !call.arguments.every((argument) => isInertArgument(argument, checker))
  )
    return 'unproven';
  const helper = calleeImplementation(call, checker);
  if (!helper || !ts.isFunctionDeclaration(helper) || helper.getSourceFile() !== call.getSourceFile())
    return 'unproven';
  let byHelper = helperContainmentByChecker.get(checker);
  if (!byHelper) helperContainmentByChecker.set(checker, (byHelper = new WeakMap()));
  const cached = byHelper.get(helper);
  if (cached) return cached;
  const result = classifyLocalHelper(helper, checker);
  byHelper.set(helper, result);
  return result;
}

// Awaits of `fn` itself (nested functions handle their own) that a try/catch does not cover.
function callbackAwaitContainment(fn: CallbackFunction, checker?: CheckerAdapter): HelperContainment {
  let found: HelperContainment = 'contained';
  function visit(node: Node): void {
    if (found === 'unproven') return;
    if (node !== fn && ts.isFunctionLike(node)) return;
    const awaits = ts.isAwaitExpression(node) || (ts.isForOfStatement(node) && node.awaitModifier);
    if (awaits && !isCaught(node, fn)) {
      const containment =
        checker && ts.isAwaitExpression(node) ? localHelperContainment(node.expression, checker) : 'unproven';
      if (containment === 'unproven' || (containment === 'declared' && found === 'contained')) found = containment;
    }
    ts.forEachChild(node, visit);
  }
  visit(fn.body);
  return found;
}

function parameterName(parameter: ParameterDeclaration): string | undefined {
  return parameter && ts.isIdentifier(parameter.name) ? parameter.name.text : undefined;
}

function looksLikeExpressHandler(fn: CallbackFunction): boolean {
  const [request, response] = fn.parameters.map(parameterName);
  // A third parameter is `next` (or an error handler's), so the handler can forward errors itself.
  return fn.parameters.length === 2 && REQUEST_PARAMETER.test(request ?? '') && RESPONSE_PARAMETER.test(response ?? '');
}

const asyncErrorPackagePrograms = new WeakMap<ProgramAdapter, boolean>();

// express-async-errors patches Express globally, so one import anywhere covers every handler.
function programPatchesAsyncErrors(program: ProgramAdapter, sourceFile: SourceFile): boolean {
  const files = program?.getSourceFiles?.() ?? program?.getToolingSourceFiles?.();
  if (!files) return ASYNC_ERROR_PACKAGES.test(sourceFile.text);
  const known = asyncErrorPackagePrograms.get(program);
  if (known !== undefined) return known;
  const patched = files.some(
    (source) =>
      !source.isDeclarationFile &&
      !normalizeSlashes(source.fileName).includes('/node_modules/') &&
      ASYNC_ERROR_PACKAGES.test(source.text),
  );
  asyncErrorPackagePrograms.set(program, patched);
  return patched;
}

function readManifest(directory: string): PackageManifest | undefined {
  try {
    return parseJsonFile(path.join(directory, 'package.json'));
  } catch {
    return undefined;
  }
}

function expressRange(manifest: PackageManifest | undefined): string | undefined {
  for (const field of DEPENDENCY_FIELDS) {
    const range = manifest?.[field]?.express;
    if (typeof range === 'string') return range;
  }
}

// Major version from a plain range such as `4.18.2`, `^4.18.2`, `~4` or `4.x`; anything else is
// unknown.
function majorOf(range: string): number | undefined {
  const match = /^\s*[\^~=v]*\s*(\d+)(?:\.[\dxX*]+)*\s*$/.exec(range);
  return match ? Number(match[1]) : undefined;
}

const expressMajorsByProgram = new WeakMap<object, Map<string, number | undefined>>();

// The Express major declared by the nearest package.json that lists express, cached per program and
// folder.
function expressMajor(program: ProgramAdapter, fileName: string): number | undefined {
  const cacheKey = program ?? expressMajorsByProgram;
  let majors = expressMajorsByProgram.get(cacheKey);
  if (!majors) {
    majors = new Map();
    expressMajorsByProgram.set(cacheKey, majors);
  }
  const start = path.dirname(fileName);
  if (majors.has(start)) return majors.get(start);
  let major: number | undefined;
  for (let directory = start; ; directory = path.dirname(directory)) {
    const range = expressRange(readManifest(directory));
    if (range !== undefined) {
      major = majorOf(range);
      break;
    }
    if (path.dirname(directory) === directory || isTempRoot(directory)) break;
  }
  majors.set(start, major);
  return major;
}

function checkRoute(node: CallExpression, context: PerformanceRuleContext): void {
  const callee = ts.skipOuterExpressions(node.expression);
  if (!ts.isPropertyAccessExpression(callee) || !ROUTE_METHODS.has(callee.name.text)) return;
  const handlers = node.arguments.filter(
    (argument): argument is CallbackFunction =>
      isAsyncFunctionArgument(argument) &&
      looksLikeExpressHandler(argument) &&
      callbackAwaitContainment(argument) === 'unproven',
  );
  if (handlers.length === 0) return;
  const sourceFile = node.getSourceFile();
  if (programPatchesAsyncErrors(context.program, sourceFile)) return;
  const major = expressMajor(context.program, sourceFile.fileName);
  if (major !== undefined && major >= FIRST_EXPRESS_MAJOR_FORWARDING_REJECTIONS) return;
  for (const handler of handlers) {
    context.report(handler, ROUTE_RULE, ROUTE_MESSAGE, major === undefined ? UNKNOWN_EXPRESS_REASON : undefined);
  }
}

function isCallbackTaker(callee: Expression): boolean {
  if (ts.isIdentifier(callee)) return TIMER_FUNCTIONS.has(callee.text);
  if (!ts.isPropertyAccessExpression(callee)) return false;
  const method = callee.name.text;
  const receiver = ts.skipOuterExpressions(callee.expression);
  if (EMITTER_METHODS.has(method)) return true;
  if (!ts.isIdentifier(receiver)) return false;
  if (method === 'nextTick') return receiver.text === 'process';
  if (method === 'schedule') return CRON_RECEIVER.test(receiver.text);
  return false;
}

// A rejection inside a worker thread's message handler ends only that worker, and the parent's
// `error` event reports it. Swallowing it there would leave the parent waiting for a reply that
// never comes.
function isWorkerPortHandler(callee: Expression, sourceFile: SourceFile): boolean {
  if (!ts.isPropertyAccessExpression(callee) || !EMITTER_METHODS.has(callee.name.text)) return false;
  const receiver = ts.skipOuterExpressions(callee.expression);
  return ts.isIdentifier(receiver) && receiver.text === 'parentPort' && WORKER_THREADS_MODULE.test(sourceFile.text);
}

// `traverse.on(predicate, handler)` registers a visitor whose caller awaits it, not an event listener:
// an emitter names its event with a string or symbol, never a function.
function registersPredicate(node: CallExpression, callee: Expression, checker: CheckerAdapter | undefined): boolean {
  if (!ts.isPropertyAccessExpression(callee) || !EMITTER_METHODS.has(callee.name.text) || !node.arguments.length)
    return false;
  const eventName = ts.skipOuterExpressions(node.arguments[0]);
  if (ts.isArrowFunction(eventName) || ts.isFunctionExpression(eventName)) return true;
  return (checker?.getTypeAtLocation(eventName).getCallSignatures().length ?? 0) > 0;
}

function checkCallback(node: CallExpression, context: PerformanceRuleContext): void {
  const callee = ts.skipOuterExpressions(node.expression);
  if (!isCallbackTaker(callee) || isWorkerPortHandler(callee, node.getSourceFile())) return;
  if (registersPredicate(node, callee, context.checker)) return;
  const testReason =
    classifyExecutionContext(node.getSourceFile()).runtime === 'test-fixture'
      ? 'Runs in a test fixture rather than a production process.'
      : undefined;
  for (const argument of node.arguments) {
    if (!isAsyncFunctionArgument(argument)) continue;
    const containment = callbackAwaitContainment(argument, context.checker);
    if (containment === 'contained') continue;
    const helperReason =
      containment === 'declared'
        ? 'The local helper declares a primitive result and catches failures, although a returned value is untyped.'
        : undefined;
    context.report(argument, CALLBACK_RULE, CALLBACK_MESSAGE, testReason ?? helperReason);
  }
}

function check(node: CallExpression, context: PerformanceRuleContext): void {
  checkRoute(node, context);
  checkCallback(node, context);
}

export { check, expressMajor, FIRST_EXPRESS_MAJOR_FORWARDING_REJECTIONS };
