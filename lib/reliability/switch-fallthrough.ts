// Whether a `case` can run on into the next one, judged from its own jumps and the labels that enter it.
import { ts } from '../performance/engine/compiler.js';
import { unwrapExpression } from '../shared/analysis/ast-semantics.js';
import { walkNodes } from './walk.js';
import type { Expression, Node, Statement } from 'typescript';
import type { CheckerAdapter } from '../shared/types.js';

// The value of a literal `case` label; `undefined` for `default` and anything computed.
type CaseValue = string | number | undefined;

// A switched binding. Its value inside a `case` is its label only while nothing reassigns it.
interface Subject {
  symbol: object;
  isReassigned: boolean;
  checker: CheckerAdapter;
}

function literalValue(expression: Node): CaseValue {
  const node = unwrapExpression(expression);
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken) {
    const operand = literalValue(node.operand);
    return typeof operand === 'number' ? -operand : undefined;
  }
}

function isSubject(node: Node, { symbol, checker }: Subject): boolean {
  return ts.isIdentifier(node) && checker.getSymbolAtLocation(node) === symbol;
}

function readsSubject(condition: Expression, subject: Subject): boolean {
  let isRead = false;
  walkNodes(condition, (node: Node) => {
    isRead ||= isSubject(node, subject);
  });
  return isRead;
}

// Only a comparison of the subject with a literal of the same type is decided; anything else is unknown.
function conditionFor(condition: Expression, value: CaseValue, subject: Subject): boolean | undefined {
  const node = unwrapExpression(condition);
  if (value === undefined || subject.isReassigned || !ts.isBinaryExpression(node)) return;
  const operands = [node.left, node.right].map((operand) => unwrapExpression(operand));
  if (!operands.some((operand) => isSubject(operand, subject))) return;
  const [left, right] = operands.map((operand) => (isSubject(operand, subject) ? value : literalValue(operand)));
  if (left === undefined || right === undefined || typeof left !== typeof right) return;
  switch (node.operatorToken.kind) {
    case ts.SyntaxKind.EqualsEqualsToken:
    case ts.SyntaxKind.EqualsEqualsEqualsToken:
      return left === right;
    case ts.SyntaxKind.ExclamationEqualsToken:
    case ts.SyntaxKind.ExclamationEqualsEqualsToken:
      return left !== right;
    case ts.SyntaxKind.LessThanToken:
      return left < right;
    case ts.SyntaxKind.LessThanEqualsToken:
      return left <= right;
    case ts.SyntaxKind.GreaterThanToken:
      return left > right;
    case ts.SyntaxKind.GreaterThanEqualsToken:
      return left >= right;
    default:
      // Any other operator leaves the comparison unknown.
      return;
  }
}

// A `case` ending this way never runs on into the next one.
function endsInJump(statements: readonly Node[]): boolean {
  const last = statements[statements.length - 1];
  if (!last) return false;
  if (ts.isBlock(last)) return endsInJump([...last.statements]);
  return (
    ts.isBreakStatement(last) || ts.isContinueStatement(last) || ts.isReturnStatement(last) || ts.isThrowStatement(last)
  );
}

// Whether an `if` in a `case` jumps for every value that can enter it. A condition that does not read the switched
// binding may go either way. One that does must be shown to let some label run on.
function alwaysJumps(statement: Statement, values: CaseValue[], subject: Subject | undefined): boolean {
  if (ts.isBlock(statement)) return statement.statements.some((child) => alwaysJumps(child, values, subject));
  if (!ts.isIfStatement(statement)) return false;
  const thenJumps = endsInJump([statement.thenStatement]);
  const elseJumps = Boolean(statement.elseStatement && endsInJump([statement.elseStatement]));
  if (thenJumps && elseJumps) return true;
  if ((!thenJumps && !elseJumps) || !subject || !readsSubject(statement.expression, subject)) return false;
  // Running on needs the condition to pick the branch that does not jump.
  return !values.some((value) => conditionFor(statement.expression, value, subject) === elseJumps);
}

export { alwaysJumps, endsInJump, literalValue };
export type { CaseValue, Subject };
