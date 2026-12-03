import { ts } from '../engine/compiler.js';
import { mentions } from './sequential-loops.js';
import type { CallExpression, Expression, Node } from 'typescript';
import type { FunctionWithBody } from '../../shared/types/function-summaries.js';
import type { RepeatOwner } from '../types/repeat-owner.js';

// Reading a lookup is `has`/`get`; the guard is a miss on one of them.
const lookupMethods = new Set(['has', 'get']);
const lookupConstructors = new Set(['Map', 'Set']);

function isAwaited(initializer: Expression | undefined): boolean {
  return !!initializer && ts.isAwaitExpression(ts.skipOuterExpressions(initializer));
}

// Names of the variables declared in `scope` from an awaited call: the batched read's result.
function awaitedNames(scope: Node): Set<string> {
  const names = new Set<string>();
  (function visit(node: Node): void {
    if (ts.isFunctionLike(node) && node !== scope) return;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && isAwaited(node.initializer))
      names.add(node.name.text);
    ts.forEachChild(node, visit);
  })(scope);
  return names;
}

function enclosingFunction(node: Node): Node | undefined {
  for (let current = node.parent; current; current = current.parent) if (ts.isFunctionLike(current)) return current;
}

// `new Map(items.map(...))`: a lookup built from the result of an awaited read in the same function.
function isLookupFromBatchedRead(lookup: Expression, owner: Node): boolean {
  const scope = enclosingFunction(owner);
  if (!ts.isIdentifier(lookup) || !scope) return false;
  let built = false;
  (function visit(node: Node): void {
    if (built || (ts.isFunctionLike(node) && node !== scope)) return;
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === lookup.text &&
      node.initializer &&
      ts.isNewExpression(node.initializer) &&
      ts.isIdentifier(node.initializer.expression) &&
      lookupConstructors.has(node.initializer.expression.text)
    )
      built = mentions(node.initializer, awaitedNames(scope));
    ts.forEachChild(node, visit);
  })(scope);
  return built;
}

function missedLookup(condition: Expression): Expression | undefined {
  const negated = ts.skipOuterExpressions(condition);
  if (!ts.isPrefixUnaryExpression(negated) || negated.operator !== ts.SyntaxKind.ExclamationToken) return;
  const lookup = ts.skipOuterExpressions(negated.operand);
  if (!ts.isCallExpression(lookup) || !ts.isPropertyAccessExpression(lookup.expression)) return;
  return lookupMethods.has(lookup.expression.name.text) ? lookup.expression.expression : undefined;
}

// The call sits in the branch of `if (!byId.has(id))` taken for ids the batched read did not return.
function isGuardedByMiss(call: CallExpression, owner: RepeatOwner): boolean {
  for (let node: Node = call; node.parent && node !== owner; node = node.parent) {
    const parent: Node = node.parent;
    if (ts.isFunctionLike(parent)) return false;
    if (!ts.isIfStatement(parent) || parent.thenStatement !== node) continue;
    const lookup = missedLookup(parent.expression);
    if (lookup && isLookupFromBatchedRead(lookup, owner)) return true;
  }
  return false;
}

function isMissCheck(condition: Expression, names: ReadonlySet<string>): boolean {
  const test = ts.skipOuterExpressions(condition);
  if (ts.isPrefixUnaryExpression(test))
    return test.operator === ts.SyntaxKind.ExclamationToken && mentions(test.operand, names);
  return (
    ts.isBinaryExpression(test) &&
    test.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
    mentions(test.left, names) &&
    (test.right.kind === ts.SyntaxKind.NullKeyword || ts.isIdentifier(test.right))
  );
}

function throwsDirectly(statement: Node): boolean {
  if (ts.isThrowStatement(statement)) return true;
  return ts.isBlock(statement) && statement.statements.length === 1 && ts.isThrowStatement(statement.statements[0]);
}

// `const item = await repo.findOne(...); if (!item) throw new NotFoundException();`
function throwsWhenReadMisses(declaration: FunctionWithBody): boolean {
  const names = awaitedNames(declaration);
  let throws = false;
  (function visit(node: Node): void {
    if (throws || (ts.isFunctionLike(node) && node !== declaration)) return;
    if (ts.isIfStatement(node) && !node.elseStatement)
      throws = throwsDirectly(node.thenStatement) && isMissCheck(node.expression, names);
    ts.forEachChild(node, visit);
  })(declaration);
  return throws;
}

/**
 * A validation loop after a batched read: only ids missing from the result reach the call, and the
 * callee throws on that miss, so the first iteration that reaches it ends the loop.
 */
function isThrowOnMissValidation(call: CallExpression, owner: RepeatOwner, callee: FunctionWithBody): boolean {
  return isGuardedByMiss(call, owner) && throwsWhenReadMisses(callee);
}

export { isThrowOnMissValidation };
