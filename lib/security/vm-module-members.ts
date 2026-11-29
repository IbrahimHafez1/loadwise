import { ts } from '../performance/engine/compiler.js';
import { resolveRequiredModule, staticMemberName, unwrapExpression } from '../shared/analysis/ast-semantics.js';
import type { CheckerAdapter } from '../shared/types.js';
import type { Expression, Identifier, Node, Statement } from 'typescript';

function priorReplacement(
  statements: readonly Statement[],
  before: Statement | undefined,
  receiver: Identifier,
  member: string,
  checker: CheckerAdapter,
): boolean | undefined {
  const receiverSymbol = checker.getSymbolAtLocation(receiver);
  for (let index = before ? statements.indexOf(before) - 1 : statements.length - 1; index >= 0; index--) {
    const statement = statements[index];
    if (!ts.isExpressionStatement(statement)) continue;
    const assignment = unwrapExpression(statement.expression);
    if (!ts.isBinaryExpression(assignment)) continue;
    const operator = assignment.operatorToken.kind;
    if (operator < ts.SyntaxKind.FirstAssignment || operator > ts.SyntaxKind.LastAssignment) continue;
    const target = unwrapExpression(assignment.left);
    if (!ts.isPropertyAccessExpression(target) && !ts.isElementAccessExpression(target)) continue;
    const owner = unwrapExpression(target.expression);
    if (!ts.isIdentifier(owner) || owner.text !== receiver.text || staticMemberName(target) !== member) continue;
    if (checker.getSymbolAtLocation(owner) !== receiverSymbol) continue;
    const replacement = unwrapExpression(assignment.right);
    return (
      operator === ts.SyntaxKind.EqualsToken &&
      (ts.isArrowFunction(replacement) || ts.isFunctionExpression(replacement))
    );
  }
}

function hasVmMemberReplacement(call: Node, receiver: Expression, member: string, checker: CheckerAdapter): boolean {
  if (!ts.isIdentifier(receiver)) return false;
  const declaration = checker.getSymbolAtLocation(receiver)?.declarations?.[0];
  if (!declaration) return false;
  // A namespace import exposes named exports. A default import or require exposes the mutable object.
  const mutableModule =
    ts.isImportClause(declaration) ||
    ts.isImportEqualsDeclaration(declaration) ||
    (ts.isVariableDeclaration(declaration) &&
      declaration.initializer &&
      resolveRequiredModule(unwrapExpression(declaration.initializer), checker));
  if (!mutableModule) return false;

  const statement = ts.findAncestor(call, (node): node is Statement => ts.isStatement(node) && ts.isBlock(node.parent));
  if (statement && ts.isBlock(statement.parent)) {
    const local = priorReplacement(statement.parent.statements, statement, receiver, member, checker);
    if (local !== undefined) return local;
  }
  const source = call.getSourceFile();
  const topLevel = ts.findAncestor(call, (node): node is Statement => ts.isStatement(node) && node.parent === source);
  // Calls inside functions have no fixed order relative to a module-level write.
  const before = ts.findAncestor(call, ts.isFunctionLike) ? undefined : topLevel;
  return priorReplacement(source.statements, before, receiver, member, checker) ?? false;
}

export { hasVmMemberReplacement };
