// The interval rule of the resource-leak checker: a `setInterval` whose handle is dropped or never cleared.
import { ts } from '../performance/engine/compiler.js';
import { calleeName } from '../performance/analysis/call-syntax.js';
import { walkNodes } from './walk.js';
import type { CallExpression, Expression, Node, SourceFile } from 'typescript';
import type { CheckerAdapter, Finding } from '../shared/types.js';
import {
  declaringStatement,
  findingAt,
  importedReference,
  importsModule,
  noMethods,
  outermostWrapper,
  referenceKind,
  referencesTo,
  sameMembers,
} from './resource-leaks.js';

const frontendFramework = /^(?:react|preact|vue|@vue\/.+|svelte|solid-js|@angular\/core)$/;
const frontendLifecycleCallbacks = new Set([
  'useEffect',
  'useLayoutEffect',
  'useInsertionEffect',
  'onMounted',
  'onBeforeMount',
  'onUpdated',
  'onActivated',
  'watch',
  'watchEffect',
  'watchPostEffect',
]);
const frontendLifecycleMethods = new Set([
  'setup',
  'mounted',
  'created',
  'beforeMount',
  'componentDidMount',
  'componentDidUpdate',
  'ngOnInit',
  'ngOnChanges',
  'ngAfterViewInit',
  'ngAfterContentInit',
]);
const startupFunctionNames = new Set(['main', 'bootstrap']);
// A background timer started here is the singleton timer of the service, not one per call.
const singletonInitializerNames = new Set([
  'onModuleInit',
  'onApplicationBootstrap',
  'init',
  'initialize',
  'start',
  'setup',
  'register',
  'listen',
]);
// A callback of these runs once when the program starts, like top-level code.
const startupCallbackOwners = new Set(['listen', 'once', 'then', 'whenReady', 'ready']);
const reactHookName = /^use[A-Z]/;

function functionNameOf(functionNode: Node): string | undefined {
  if (
    (ts.isMethodDeclaration(functionNode) ||
      ts.isFunctionDeclaration(functionNode) ||
      ts.isFunctionExpression(functionNode)) &&
    functionNode.name &&
    ts.isIdentifier(functionNode.name)
  )
    return functionNode.name.text;
  if (!ts.isArrowFunction(functionNode) && !ts.isFunctionExpression(functionNode)) return;
  const owner = functionNode.parent;
  if ((ts.isPropertyAssignment(owner) || ts.isVariableDeclaration(owner)) && ts.isIdentifier(owner.name))
    return owner.name.text;
}

// A callback handed directly to a call, as opposed to one stored under a name.
function callbackOwner(functionNode: Node): CallExpression | undefined {
  const call = functionNode.parent;
  return ts.isCallExpression(call) && call.arguments.some((argument) => argument === functionNode) ? call : undefined;
}

// React, Vue and Angular lifecycles are covered by the frontend cleanup rules.
function insideFrontendLifecycle(node: Node): boolean {
  for (let current = node.parent; current; current = current.parent) {
    if (!ts.isFunctionLike(current)) continue;
    const name = functionNameOf(current);
    if (name !== undefined && (frontendLifecycleMethods.has(name) || reactHookName.test(name))) return true;
    const owner = callbackOwner(current);
    const ownerName = owner && calleeName(owner);
    if (ownerName !== undefined && frontendLifecycleCallbacks.has(ownerName)) return true;
  }
  return false;
}

// `main()`, an immediately invoked function or a `listen(...)` callback runs once at startup, where a
// timer that lives as long as the process is intended.
function isStartupFunction(functionNode: Node): boolean {
  const name = functionNameOf(functionNode);
  if (name !== undefined && startupFunctionNames.has(name)) return true;
  const call =
    ts.isFunctionExpression(functionNode) || ts.isArrowFunction(functionNode)
      ? outermostWrapper(functionNode).parent
      : undefined;
  if (call && ts.isCallExpression(call) && ts.skipOuterExpressions(call.expression) === functionNode) return true;
  const owner = callbackOwner(functionNode);
  const ownerName = owner && calleeName(owner);
  return ownerName !== undefined && startupCallbackOwners.has(ownerName);
}

// A constructor or lifecycle hook runs once per instance of a singleton service, so a timer it
// starts without keeping the handle is the service's background timer.
function isSingletonInitializer(functionNode: Node): boolean {
  if (ts.isConstructorDeclaration(functionNode)) return true;
  const name = functionNameOf(functionNode);
  return name !== undefined && singletonInitializerNames.has(name);
}

function enclosingFunction(node: Node): Node | undefined {
  for (let current = node.parent; current; current = current.parent) if (ts.isFunctionLike(current)) return current;
}

// Names that reach `clearInterval`, or that get `.unref()`: an unref'd timer does not keep the process
// alive, so it is a deliberate background timer.
interface HandledNames {
  cleared: Set<string>;
  unreferenced: Set<string>;
}

function nameOfHandle(expression: Expression): string | undefined {
  const handle = ts.skipOuterExpressions(expression);
  if (ts.isIdentifier(handle)) return handle.text;
  return ts.isPropertyAccessExpression(handle) ? handle.name.text : undefined;
}

function collectHandledNames(sourceFile: SourceFile): HandledNames {
  const handled: HandledNames = { cleared: new Set(), unreferenced: new Set() };
  walkNodes(sourceFile, (node: Node) => {
    if (!ts.isCallExpression(node)) return;
    const callee = ts.skipOuterExpressions(node.expression);
    const calledName = calleeName(node);
    if (calledName === 'clearInterval' || calledName === 'clearTimeout') {
      const name = node.arguments[0] && nameOfHandle(node.arguments[0]);
      if (name !== undefined) handled.cleared.add(name);
    } else if (calledName === 'unref' && ts.isPropertyAccessExpression(callee)) {
      const name = nameOfHandle(callee.expression);
      if (name !== undefined) handled.unreferenced.add(name);
    }
  });
  return handled;
}

function isIntervalCall(call: CallExpression, checker: CheckerAdapter): boolean {
  const callee = ts.skipOuterExpressions(call.expression);
  if (ts.isPropertyAccessExpression(callee)) {
    const receiver = ts.skipOuterExpressions(callee.expression);
    return (
      callee.name.text === 'setInterval' &&
      ts.isIdentifier(receiver) &&
      ['window', 'globalThis'].includes(receiver.text)
    );
  }
  if (!ts.isIdentifier(callee) || callee.text !== 'setInterval') return false;
  const origin = importedReference(callee, checker);
  if (origin) return origin.moduleName === 'timers' && sameMembers(origin.members, ['setInterval']);
  // A local function that happens to be named setInterval is not the timer.
  const declarations = checker.getSymbolAtLocation(callee)?.declarations ?? [];
  return declarations.every((declaration) => declaration.getSourceFile().isDeclarationFile);
}

function isDiscarded(node: Node): boolean {
  const parent = node.parent;
  if (ts.isExpressionStatement(parent)) return true;
  return ts.isVoidExpression(parent) && ts.isExpressionStatement(parent.parent);
}

function intervalLeaks(call: CallExpression, checker: CheckerAdapter, handled: HandledNames): boolean {
  const node = outermostWrapper(call);
  const parent = node.parent;
  if (isDiscarded(node)) return true;
  if (ts.isVariableDeclaration(parent) && parent.initializer === node && ts.isIdentifier(parent.name)) {
    const statement = declaringStatement(parent);
    if (!statement) return false;
    // Anything beyond reading a property of the handle, clearing or returning it, ends the search.
    return referencesTo(parent, statement.parent, checker).every(
      (reference) => referenceKind(reference, statement.parent, noMethods, new Set(['unref'])) === 'use',
    );
  }
  if (
    !ts.isBinaryExpression(parent) ||
    parent.right !== node ||
    parent.operatorToken.kind !== ts.SyntaxKind.EqualsToken
  )
    return false;
  const name = nameOfHandle(parent.left);
  return name !== undefined && !handled.cleared.has(name) && !handled.unreferenced.has(name);
}

function checkIntervals(sourceFile: SourceFile, file: string, checker: CheckerAdapter, findings: Finding[]): void {
  if (!sourceFile.text.includes('setInterval')) return;
  if (importsModule(sourceFile, (moduleName) => frontendFramework.test(moduleName))) return;
  const handled = collectHandledNames(sourceFile);
  walkNodes(sourceFile, (node: Node) => {
    if (!ts.isCallExpression(node) || !isIntervalCall(node, checker)) return;
    const owner = enclosingFunction(node);
    if (!owner || isStartupFunction(owner) || insideFrontendLifecycle(node)) return;
    if (isDiscarded(outermostWrapper(node)) && isSingletonInitializer(owner)) return;
    if (!intervalLeaks(node, checker, handled)) return;
    findings.push(
      findingAt(
        sourceFile,
        file,
        node,
        'interval-not-cleared',
        'This setInterval handle is discarded or never passed to clearInterval, so the timer keeps running after its owner is gone and each call adds another. Keep the handle and clear it when the owner stops.',
      ),
    );
  });
}

export { checkIntervals, enclosingFunction, isIntervalCall };
