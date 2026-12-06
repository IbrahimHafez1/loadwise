import { ts, isDefaultLibrary } from '../engine/compiler.js';
import { enclosingFunction, isAsyncFunction } from '../../shared/analysis/ast-helpers.js';
import { outermostExpression, unwrapExpression } from '../../shared/analysis/ast-semantics.js';
import type { CallExpression, CatchClause, Node, ReturnStatement } from 'typescript';
import type { CheckerAdapter, PerformanceRuleContext, TypeAdapter } from '../../shared/types.js';

const ruleId = 'promise-return-escapes-catch';
const standardPromiseInterfaces = new Set(['Promise', 'PromiseLike']);

function returnsInsideLocalCatch(statement: ReturnStatement) {
  let guarded = false;
  let child: Node = statement;
  for (let parent = child.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isFunctionLike(parent))
      return guarded && !('asteriskToken' in parent && parent.asteriskToken) && isAsyncFunction(parent);
    if (ts.isTryStatement(parent) && child === parent.tryBlock && parent.catchClause) guarded = true;
  }
  return false;
}

function guardingCatch(statement: ReturnStatement): CatchClause | undefined {
  let child: Node = statement;
  for (let parent = child.parent; parent && !ts.isFunctionLike(parent); child = parent, parent = parent.parent) {
    if (ts.isTryStatement(parent) && child === parent.tryBlock && parent.catchClause) return parent.catchClause;
  }
}

function callsInside(node: Node) {
  const calls: CallExpression[] = [];
  (function visit(child: Node) {
    if (child !== node && ts.isFunctionLike(child)) return;
    if (ts.isCallExpression(child)) calls.push(child);
    ts.forEachChild(child, visit);
  })(node);
  return calls;
}

// `try { return withCache(load) } catch { return load() }`: the catch is a fallback that reruns the
// returned work, so awaiting would run that work a second time after it rejects.
function catchRepeatsEscapedCall(statement: ReturnStatement) {
  if (!statement.expression) return false;
  const value = ts.skipOuterExpressions(statement.expression);
  const guard = guardingCatch(statement);
  if (!guard || !ts.isCallExpression(value)) return false;
  const sourceFile = statement.getSourceFile();
  const repeatedCallees = new Set([value.expression.getText(sourceFile)]);
  for (const argument of value.arguments) if (ts.isIdentifier(argument)) repeatedCallees.add(argument.text);
  return callsInside(guard.block).some((call) =>
    repeatedCallees.has(ts.skipOuterExpressions(call.expression).getText(sourceFile)),
  );
}

const downstreamRetryReason =
  'The following promise catch repeats this call. Awaiting it here can skip that retry if the local catch recovers.';

function mayRecoverBeforeRetry(statement: ReturnStatement): boolean {
  for (
    let child: Node = statement, parent = child.parent;
    parent && !ts.isFunctionLike(parent);
    child = parent, parent = parent.parent
  ) {
    if (!ts.isTryStatement(parent)) continue;
    if (parent.finallyBlock) return true;
    if (child !== parent.tryBlock || !parent.catchClause) continue;
    // Logging and local declarations before an unconditional throw still let the downstream retry run.
    const exit = parent.catchClause.block.statements.find(
      (step) => !ts.isExpressionStatement(step) && !ts.isVariableStatement(step) && !ts.isEmptyStatement(step),
    );
    if (!exit || !ts.isThrowStatement(exit)) return true;
  }
  return false;
}

function sameRetryOperand(left: Node, right: Node, checker: CheckerAdapter): boolean {
  left = unwrapExpression(left);
  right = unwrapExpression(right);
  if (left.kind === ts.SyntaxKind.ThisKeyword && right.kind === ts.SyntaxKind.ThisKeyword) {
    // Only sibling arrow callbacks inherit the same receiver from their enclosing scope.
    const first = enclosingFunction(left);
    const retry = enclosingFunction(right);
    return !!first && ts.isArrowFunction(first) && !!retry && ts.isArrowFunction(retry);
  }
  if (ts.isIdentifier(left) && ts.isIdentifier(right)) {
    const declaration = checker.getSymbolAtLocation(left)?.declarations?.[0];
    return !!declaration && declaration === checker.getSymbolAtLocation(right)?.declarations?.[0];
  }
  if (ts.isPropertyAccessExpression(left) && ts.isPropertyAccessExpression(right)) {
    return left.name.text === right.name.text && sameRetryOperand(left.expression, right.expression, checker);
  }
  return (
    ts.isLiteralExpression(left) &&
    ts.isLiteralExpression(right) &&
    left.kind === right.kind &&
    left.text === right.text
  );
}

// Awaiting a returned call inside a .then() callback can turn a rejection into a local recovery,
// bypassing the immediate .catch() that would have retried the same operation.
function hasDownstreamRetry(statement: ReturnStatement, checker: CheckerAdapter): boolean {
  const value = statement.expression && ts.skipOuterExpressions(statement.expression);
  if (!value || !ts.isCallExpression(value)) return false;
  const enclosing = enclosingFunction(statement);
  const handler = enclosing && outermostExpression(enclosing);
  const then = handler?.parent;
  if (
    !then ||
    !ts.isCallExpression(then) ||
    then.arguments[0] !== handler ||
    !ts.isPropertyAccessExpression(then.expression) ||
    then.expression.name.text !== 'then'
  )
    return false;
  const member = then.parent;
  if (!ts.isPropertyAccessExpression(member) || member.expression !== then || member.name.text !== 'catch')
    return false;
  const catcher = member.parent;
  if (!ts.isCallExpression(catcher) || catcher.expression !== member) return false;
  const fallback = unwrapExpression(catcher.arguments[0]);
  if (!fallback || !(ts.isArrowFunction(fallback) || ts.isFunctionExpression(fallback))) return false;
  const last = ts.isBlock(fallback.body) ? fallback.body.statements.at(-1) : fallback.body;
  const result = unwrapExpression(last && ts.isReturnStatement(last) ? last.expression : last);
  const returned = result && ts.isAwaitExpression(result) ? unwrapExpression(result.expression) : result;
  return (
    !!returned &&
    ts.isCallExpression(returned) &&
    sameRetryOperand(value.expression, returned.expression, checker) &&
    value.arguments.length === returned.arguments.length &&
    value.arguments.every((arg, index) => sameRetryOperand(arg, returned.arguments[index], checker)) &&
    mayRecoverBeforeRetry(statement)
  );
}

function isStandardPromise(type: TypeAdapter, checker: CheckerAdapter): boolean {
  if (type.isUnion()) return (type.types ?? []).every((member) => isStandardPromise(member, checker));
  return (
    type.getProperty('then')?.declarations?.some((declaration) => {
      const owner = declaration.parent;
      return (
        ts.isInterfaceDeclaration(owner) &&
        standardPromiseInterfaces.has(owner.name.text) &&
        isDefaultLibrary(checker, declaration.getSourceFile())
      );
    }) ?? false
  );
}

// `return new Promise((resolve) => ...)` without a `reject` parameter and without a synchronous
// throw never rejects asynchronously.
function isResolveOnlyNewPromise(value: Node): boolean {
  if (!ts.isNewExpression(value) || !ts.isIdentifier(value.expression) || value.expression.text !== 'Promise') {
    return false;
  }
  const executor = value.arguments?.[0] && ts.skipOuterExpressions(value.arguments[0]);
  if (!executor || (!ts.isArrowFunction(executor) && !ts.isFunctionExpression(executor))) return false;
  if (executor.parameters.length > 1) return false;
  let throwsSync = false;
  (function visit(node: Node): void {
    if (throwsSync || (node !== executor && ts.isFunctionLike(node))) return;
    if (ts.isThrowStatement(node)) throwsSync = true;
    else ts.forEachChild(node, visit);
  })(executor.body);
  return !throwsSync;
}

const literalKinds = new Set([ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword]);

// `const Promise = globalThis.Promise` or an ambient `declare var Promise: PromiseConstructor` still names the
// global constructor.
function isGlobalPromiseAlias(declaration: Node): boolean {
  if (!ts.isVariableDeclaration(declaration)) return false;
  const initializer = declaration.initializer && ts.skipOuterExpressions(declaration.initializer);
  if (initializer) {
    return (
      ts.isPropertyAccessExpression(initializer) &&
      ts.isIdentifier(initializer.expression) &&
      initializer.expression.text === 'globalThis' &&
      initializer.name.text === 'Promise'
    );
  }
  return (
    declaration.getSourceFile().isDeclarationFile &&
    declaration.type !== undefined &&
    ts.isTypeReferenceNode(declaration.type) &&
    declaration.type.typeName.getText() === 'PromiseConstructor'
  );
}

// `Promise.resolve()` or `Promise.resolve('done')` is already fulfilled. Any other argument may be a
// promise that it adopts, rejection included, and a local `Promise` binding may resolve to anything.
function isFulfilledPromise(value: Node, checker: CheckerAdapter): boolean {
  if (!ts.isCallExpression(value) || !ts.isPropertyAccessExpression(value.expression)) return false;
  const { expression: receiver, name } = value.expression;
  if (!ts.isIdentifier(receiver) || receiver.text !== 'Promise' || name.text !== 'resolve') return false;
  const declarations = checker.getSymbolAtLocation(receiver)?.declarations ?? [];
  const isGlobal = (declaration: Node) =>
    isDefaultLibrary(checker, declaration.getSourceFile()) || isGlobalPromiseAlias(declaration);
  if (!declarations.length || !declarations.every(isGlobal)) return false;
  const [argument] = value.arguments;
  return !argument || ts.isLiteralExpression(argument) || literalKinds.has(argument.kind);
}

function checkPromiseReturnEscapesCatch(statement: ReturnStatement, { checker, report }: PerformanceRuleContext) {
  if (!statement.expression) return;
  const value = ts.skipOuterExpressions(statement.expression);
  if (ts.isAwaitExpression(value) || !returnsInsideLocalCatch(statement)) return;
  if (isResolveOnlyNewPromise(value) || isFulfilledPromise(value, checker)) return;
  if (!isStandardPromise(checker.getTypeAtLocation(value), checker)) return;
  report(
    statement,
    ruleId,
    'A rejection from this returned promise bypasses the local catch because the try does not await it. Use `return await` inside the try if the catch should handle the rejection.',
    catchRepeatsEscapedCall(statement)
      ? 'The catch runs the same work again as a fallback, so letting this rejection escape is likely deliberate: awaiting it would run that work twice.'
      : hasDownstreamRetry(statement, checker)
        ? downstreamRetryReason
        : undefined,
  );
}

export { checkPromiseReturnEscapesCatch, catchRepeatsEscapedCall, downstreamRetryReason };
