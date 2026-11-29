import { ts } from '../engine/compiler.js';
import { isUnshadowedGlobal, staticMemberName, unwrapExpression } from '../../shared/analysis/ast-semantics.js';
import type { CallExpression, Expression, Identifier, Node } from 'typescript';
import type { CheckerAdapter } from '../../shared/types.js';

const ARRAY_LOOP_METHODS = new Set(['forEach', 'map', 'reduce', 'flatMap', 'filter']);
const MAX_SOURCE_DEPTH = 3;

// `Promise.all(...)`, `Promise['all'](...)` or `(JSON).stringify(...)` on the unshadowed global.
function isGlobalMethodCall(call: CallExpression, global: string, method: string, checker: CheckerAdapter): boolean {
  const callee = unwrapExpression(call.expression);
  return (
    (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) &&
    staticMemberName(callee) === method &&
    isUnshadowedGlobal(unwrapExpression(callee.expression), global, checker)
  );
}

function isStatementLoop(node: Node): boolean {
  return (
    ts.isForStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isWhileStatement(node) ||
    ts.isDoStatement(node)
  );
}

function isArrayIterationCallback(node: Node): boolean {
  if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node)) return false;
  const parent = node.parent;
  if (!parent || !ts.isCallExpression(parent) || !ts.isPropertyAccessExpression(parent.expression)) return false;
  return ARRAY_LOOP_METHODS.has(parent.expression.name.text) && parent.arguments[0] === node;
}

function enclosingLoop(node: Node): Node | undefined {
  let current: Node | undefined = node.parent;
  while (current) {
    if (isStatementLoop(current)) return current;
    if (isArrayIterationCallback(current)) return current.parent;
    if (ts.isFunctionLike(current)) return undefined;
    current = current.parent;
  }
  return undefined;
}

function containsMatchingNode(root: Node, predicate: (node: Node) => boolean, stopAtFunctions = true): boolean {
  let found = false;
  function visit(node: Node): void {
    if (found) return;
    if (predicate(node)) {
      found = true;
      return;
    }
    if (stopAtFunctions && node !== root && ts.isFunctionLike(node)) return;
    ts.forEachChild(node, visit);
  }
  visit(root);
  return found;
}

// The initializer of a local `const` that `identifier` names directly or destructures, as in
// `const ids = req.body.ids` or `const { ids } = req.body`.
function constSource(identifier: Identifier, checker: CheckerAdapter): Expression | undefined {
  const declaration = valueSymbol(identifier, checker)?.declarations?.[0];
  if (!declaration || declaration.getSourceFile() !== identifier.getSourceFile()) return;
  const variable =
    ts.isBindingElement(declaration) && ts.isObjectBindingPattern(declaration.parent) && !declaration.dotDotDotToken
      ? declaration.parent.parent
      : declaration;
  if (!ts.isVariableDeclaration(variable) || !ts.isVariableDeclarationList(variable.parent)) return;
  if ((variable.parent.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const) return;
  const initializer = unwrapExpression(variable.initializer);
  return initializer && !ts.isFunctionLike(initializer) ? initializer : undefined;
}

function valueSymbol(identifier: Identifier, checker: CheckerAdapter) {
  const parent = identifier.parent;
  return ts.isShorthandPropertyAssignment(parent) && parent.name === identifier
    ? checker.getShorthandAssignmentValueSymbol(parent)
    : checker.getSymbolAtLocation(identifier);
}

export {
  ARRAY_LOOP_METHODS,
  MAX_SOURCE_DEPTH,
  constSource,
  containsMatchingNode,
  enclosingLoop,
  isGlobalMethodCall,
  isStatementLoop,
  valueSymbol,
};
