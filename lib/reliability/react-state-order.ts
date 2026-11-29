// What the syntax alone shows about which parts of a function run, in what order, and which of them exclude others.
import { ts } from '../performance/engine/compiler.js';
import { neverEvaluatesRight, unwrapExpression } from '../shared/analysis/ast-semantics.js';
import { isLoop, isStableBinding } from './react-state-setter.js';
import type { CallExpression, Expression, Node } from 'typescript';
import type { CheckerAdapter } from '../shared/types.js';

// Whether evaluating `node` takes a value apart, as in `const { size } = value` or `[first] = list`.
function destructures(node: Node): boolean {
  if (ts.isFunctionLike(node)) return false;
  if (ts.isVariableDeclaration(node) && !ts.isIdentifier(node.name)) return true;
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    const target = node.left;
    if (ts.isObjectLiteralExpression(target) || ts.isArrayLiteralExpression(target)) return true;
  }
  return Boolean(ts.forEachChild(node, (child) => destructures(child) || undefined));
}

function isShortCircuit(operator: number): boolean {
  return (
    operator === ts.SyntaxKind.AmpersandAmpersandToken ||
    operator === ts.SyntaxKind.BarBarToken ||
    operator === ts.SyntaxKind.QuestionQuestionToken ||
    operator === ts.SyntaxKind.AmpersandAmpersandEqualsToken ||
    operator === ts.SyntaxKind.BarBarEqualsToken ||
    operator === ts.SyntaxKind.QuestionQuestionEqualsToken
  );
}

// Whether the code around `node` can carry on without having run all of it, such as the right side of `&&`. The arms
// of `if` and `?:`, loop bodies, labels, `switch` and `try` follow the paths through them instead.
function mayBeSkipped(node: Node): boolean {
  // The only functions walked are callbacks and awaited invocations.
  if (ts.isFunctionLike(node)) return true;
  const parent = node.parent;
  if (ts.isForStatement(parent)) return node === parent.incrementor;
  if (ts.isBinaryExpression(parent)) return node === parent.right && isShortCircuit(parent.operatorToken.kind);
  // Arguments of `log?.(...)` do not run when there is nothing to call.
  if (!ts.isCallExpression(parent) || !(parent.flags & ts.NodeFlags.OptionalChain)) return false;
  return node !== parent.expression;
}

// A function written in a call runs only once the callee and every argument have been evaluated.
function forEachOperand(call: CallExpression, walk: (child: Node) => void) {
  const operands = [call.expression, ...call.arguments];
  const isFunction = (operand: Expression) => ts.isFunctionLike(unwrapExpression(operand));
  for (const operand of operands) if (!isFunction(operand)) walk(operand);
  for (const operand of operands) if (isFunction(operand)) walk(operand);
}

// A `for` increment runs after the body, although it is written before it.
function forEachInRunningOrder(node: Node, walk: (child: Node) => void, checker: CheckerAdapter) {
  if (ts.isBinaryExpression(node) && neverEvaluatesRight(node, checker)) {
    walk(node.left);
    return;
  }
  if (ts.isCallExpression(node)) {
    forEachOperand(node, walk);
    return;
  }
  if (!ts.isForStatement(node)) {
    ts.forEachChild(node, walk);
    return;
  }
  for (const part of [node.initializer, node.condition, node.statement, node.incrementor]) if (part) walk(part);
}

interface ExclusiveBranches {
  condition: Expression;
  first: Node;
  second: Node | undefined;
}

function exclusiveBranches(node: Node): ExclusiveBranches | undefined {
  if (ts.isIfStatement(node))
    return { condition: node.expression, first: node.thenStatement, second: node.elseStatement };
  if (ts.isConditionalExpression(node))
    return { condition: node.condition, first: node.whenTrue, second: node.whenFalse };
}

// `ready` or `!ready`, where `ready` keeps one value for as long as `root` runs.
interface Guard {
  symbol: object;
  isNegated: boolean;
}

function guardOf(condition: Expression, root: Node, checker: CheckerAdapter): Guard | undefined {
  const expression = unwrapExpression(condition);
  const isNegated = ts.isPrefixUnaryExpression(expression) && expression.operator === ts.SyntaxKind.ExclamationToken;
  const operand = isNegated ? unwrapExpression(expression.operand) : expression;
  if (!ts.isIdentifier(operand) || !isStableBinding(operand, checker)) return;
  const symbol = checker.getSymbolAtLocation(operand);
  const declaration = symbol?.declarations?.[0];
  if (!symbol || !declaration) return;
  // A binding made inside a loop or callback of `root` is a new one on each run of it.
  const isInRoot = root.pos <= declaration.pos && declaration.end <= root.end;
  const repeats =
    isInRoot &&
    ts.findAncestor(declaration.parent, (node) => (node === root ? 'quit' : isLoop(node) || ts.isFunctionLike(node)));
  return repeats ? undefined : { symbol, isNegated };
}

// Whether `node` is written after `statement` in the same list, so that it runs only once `statement` has completed.
function followsInSameList(node: Node, statement: Node): boolean {
  const list = statement.parent;
  const isList = ts.isBlock(list) || ts.isCaseClause(list) || ts.isDefaultClause(list);
  return isList && statement.end <= node.pos && node.end <= list.end;
}

export { destructures, exclusiveBranches, followsInSameList, forEachInRunningOrder, guardOf, mayBeSkipped };
export type { ExclusiveBranches };
