// Small syntax helpers that rules share. They read `ts` from the engine at call time, so they work on
// trees from both the bundled and the native compiler; trees parsed directly with bundled TypeScript
// (the maintainability site fixes) need their own copies.
import { ts } from '../../performance/engine/compiler.js';
import type {
  DoStatement,
  Expression,
  ForInStatement,
  ForOfStatement,
  ForStatement,
  Node,
  WhileStatement,
} from 'typescript';
import type { MethodCall } from '../../performance/types/method-call.js';

type LoopStatement = ForStatement | ForInStatement | ForOfStatement | WhileStatement | DoStatement;

function withoutParentheses(expression: Expression): Expression {
  let current = expression;
  while (ts.isParenthesizedExpression(current)) current = current.expression;
  return current;
}

// The native compiler does not export ts.isIterationStatement.
function isLoopStatement(node: Node): node is LoopStatement {
  return (
    ts.isForStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isWhileStatement(node) ||
    ts.isDoStatement(node)
  );
}

function isMemberCall(node: Node): node is MethodCall {
  return ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression);
}

function isAsyncFunction(node: Node): boolean {
  return (
    ts.canHaveModifiers(node) &&
    Boolean(ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword))
  );
}

export type { LoopStatement };
export { isAsyncFunction, isLoopStatement, isMemberCall, withoutParentheses };
