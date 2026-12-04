// Small syntax helpers that rules share. They read `ts` from the engine at call time, so they work on
// trees from both the bundled and the native compiler; trees parsed directly with bundled TypeScript
// (the maintainability site fixes) need their own copies.
import { ts } from '../../performance/engine/compiler.js';
import { isUnshadowedGlobal } from './ast-semantics.js';
import type {
  DoStatement,
  Expression,
  ForInStatement,
  ForOfStatement,
  ForStatement,
  Identifier,
  Node,
  SignatureDeclaration,
  WhileStatement,
} from 'typescript';
import type { MethodCall } from '../../performance/types/method-call.js';
import type { CheckerAdapter } from '../types.js';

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

// Without the checker, which site fixes do not have, the name alone decides.
function isGlobalNamed(identifier: Identifier, name: string, checker: CheckerAdapter | undefined): boolean {
  return checker ? isUnshadowedGlobal(identifier, name, checker) : identifier.text === name;
}

// An identifier that is not declared by the project: a global such as `fetch` or `Response`.
function isGlobalIdentifier(identifier: Identifier, checker: CheckerAdapter): boolean {
  const declaration = checker.getSymbolAtLocation(identifier)?.declarations?.[0];
  return !declaration || declaration.getSourceFile().isDeclarationFile;
}

// The nearest function-like ancestor, crossing class boundaries; never the node itself.
function enclosingFunction(node: Node): SignatureDeclaration | undefined {
  return ts.findAncestor(node.parent, ts.isFunctionLike);
}

export type { LoopStatement };
export {
  enclosingFunction,
  isAsyncFunction,
  isGlobalIdentifier,
  isGlobalNamed,
  isLoopStatement,
  isMemberCall,
  withoutParentheses,
};
