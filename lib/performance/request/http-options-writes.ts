// Whether code may change the time limit of a const options object after its literal.
import { ts } from '../engine/compiler.js';
import { effectiveProperty, staticMemberName } from '../../shared/analysis/ast-semantics.js';
import type { CallExpression, Identifier, Node, ObjectLiteralExpression, VariableDeclaration } from 'typescript';
import type { CheckerAdapter } from '../../shared/types.js';

interface LimitWatch {
  limitKeys: readonly string[];
  // `&&=` only writes over a truthy value.
  truthyKeys: readonly string[];
  // Without an own signal, a new prototype can supply one.
  mayInheritSignal: boolean;
  // Whether a call that redefines the object can run before the request reads it.
  runsBeforeRequest: (write: Node) => boolean;
}

// Every use of a variable in its file.
function bindingUses(declaration: VariableDeclaration, checker: CheckerAdapter): Identifier[] {
  const uses: Identifier[] = [];
  if (!ts.isIdentifier(declaration.name)) return uses;
  const name = declaration.name.text;
  (function visit(node: Node): void {
    if (ts.isIdentifier(node) && node.text === name && node !== declaration.name) {
      const target = checker.getSymbolAtLocation(node)?.declarations?.[0];
      if (target?.pos === declaration.pos && target.getSourceFile() === declaration.getSourceFile()) uses.push(node);
    }
    ts.forEachChild(node, visit);
  })(declaration.getSourceFile());
  return uses;
}

// The expression with the parentheses and type syntax around it.
function outsideWrappers(node: Node): Node {
  let current = node;
  while (
    ts.isParenthesizedExpression(current.parent) ||
    ts.isAsExpression(current.parent) ||
    ts.isNonNullExpression(current.parent) ||
    ts.isSatisfiesExpression(current.parent) ||
    ts.isTypeAssertionExpression(current.parent)
  )
    current = current.parent;
  return current;
}

function isLoop(node: Node): boolean {
  return (
    ts.isForStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isWhileStatement(node) ||
    ts.isDoStatement(node)
  );
}

function contains(outer: Node, inner: Node): boolean {
  return outer.pos <= inner.pos && inner.end <= outer.end;
}

function orderBeforeRequest(literal: Node, request: Node): (write: Node) => boolean {
  const sameExecutionBody = ts.findAncestor(literal, ts.isFunctionLike) === ts.findAncestor(request, ts.isFunctionLike);
  return (write) => {
    // A loop that keeps the same object runs a later write before its next request.
    if (ts.findAncestor(write, (node) => isLoop(node) && contains(node, request) && !contains(node, literal))) {
      return true;
    }
    return write.pos >= literal.end && (!sameExecutionBody || write.pos < request.pos);
  };
}

// An assignment, update, destructuring target or `delete` of `options.key` or `options[key]`.
function writesMember(access: Node, watch: LimitWatch): boolean {
  const target = outsideWrappers(access);
  const parent = target.parent;
  if (!ts.isAssignmentTarget(target) && !ts.isDeleteExpression(parent)) return false;
  const key = staticMemberName(access);
  if (key === undefined) return ts.isElementAccessExpression(access);
  if (key === '__proto__') return watch.mayInheritSignal;
  if (!watch.limitKeys.includes(key)) return false;
  const isLogicalAnd =
    ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken;
  return !isLogicalAnd || watch.truthyKeys.includes(key);
}

// `Object.assign(options, ...)`, `Reflect.set(options, ...)` and the like.
function mutatesArgument(call: CallExpression, watch: LimitWatch): boolean {
  const callee = ts.skipOuterExpressions(call.expression);
  if (!ts.isPropertyAccessExpression(callee) && !ts.isElementAccessExpression(callee)) return false;
  const owner = ts.skipOuterExpressions(callee.expression);
  if (!ts.isIdentifier(owner) || (owner.text !== 'Object' && owner.text !== 'Reflect')) return false;
  const key = call.arguments[1];
  const touchesLimit = () => !key || !ts.isStringLiteralLike(key) || watch.limitKeys.includes(key.text);
  switch (staticMemberName(callee)) {
    case 'assign':
      return owner.text === 'Object';
    case 'set':
    case 'deleteProperty':
      return owner.text === 'Reflect' && touchesLimit();
    case 'defineProperty':
      return watch.runsBeforeRequest(call) && touchesLimit();
    case 'setPrototypeOf':
      return watch.mayInheritSignal && watch.runsBeforeRequest(call);
    default:
      return false;
  }
}

// Follows the object through `const alias = options`.
function isWrittenThrough(
  declaration: VariableDeclaration,
  watch: LimitWatch,
  checker: CheckerAdapter,
  seen = new Set<VariableDeclaration>(),
): boolean {
  if (seen.has(declaration)) return false;
  seen.add(declaration);
  return bindingUses(declaration, checker).some((use) => {
    const value = outsideWrappers(use);
    const parent = value.parent;
    if (
      (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) &&
      parent.expression === value
    ) {
      return writesMember(parent, watch);
    }
    if (ts.isCallExpression(parent) && parent.arguments[0] === value) return mutatesArgument(parent, watch);
    return (
      ts.isVariableDeclaration(parent) && parent.initializer === value && isWrittenThrough(parent, watch, checker, seen)
    );
  });
}

function mayWriteLimit(
  literal: ObjectLiteralExpression,
  request: Identifier,
  limitKeys: readonly string[],
  truthyKeys: readonly string[],
  checker: CheckerAdapter,
): boolean {
  const declaration = checker.getSymbolAtLocation(request)?.declarations?.[0];
  if (!declaration || !ts.isVariableDeclaration(declaration)) return true;
  const watch: LimitWatch = {
    limitKeys,
    truthyKeys,
    mayInheritSignal:
      limitKeys.length === 1 && limitKeys[0] === 'signal' && effectiveProperty(literal, 'signal') === undefined,
    runsBeforeRequest: orderBeforeRequest(literal, request),
  };
  return isWrittenThrough(declaration, watch, checker);
}

export { bindingUses, mayWriteLimit };
