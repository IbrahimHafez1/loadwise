// Small syntax helpers shared by the reliability rules that read source files.
import { ts } from '../performance/engine/compiler.js';
import { testPathKind, testPathKindInProject } from '../shared/analysis/execution-context.js';
import { generatedSource } from '../maintainability/quality/duplicates.js';
import type { ElementAccessExpression, Expression, Node, PropertyAccessExpression, SourceFile } from 'typescript';
import type { Finding } from '../shared/types.js';
import { normalizeSlashes } from '../shared/system/posix-path.js';

type AccessExpression = PropertyAccessExpression | ElementAccessExpression;

// Static assets and bundled third-party code are copied as they are, not maintained here.
const vendoredFolder = /(?:^|\/)(?:vendors?|third[-_]party|assets)\//i;

// Test, vendored and generated sources are not the project's own code to fix.
function isIgnoredSource(sourceFile: SourceFile, file: string): boolean {
  return (
    Boolean(testPathKind(file) ?? testPathKindInProject(sourceFile.fileName)) ||
    vendoredFolder.test(normalizeSlashes(file)) ||
    generatedSource(sourceFile, file)
  );
}

function findingAt(sourceFile: SourceFile, file: string, node: Node, ruleId: string, message: string): Finding {
  const position = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  return { file, line: position.line + 1, column: position.character + 1, ruleId, message };
}

function withoutParentheses(expression: Expression): Expression {
  let current = expression;
  while (ts.isParenthesizedExpression(current)) current = current.expression;
  return current;
}

function isAccess(node: Node): node is AccessExpression {
  return ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node);
}

function isAssignmentOperator(kind: number): boolean {
  return kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
}

function isEqualityOperator(kind: number): boolean {
  return (
    kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
    kind === ts.SyntaxKind.EqualsEqualsToken ||
    kind === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
    kind === ts.SyntaxKind.ExclamationEqualsToken
  );
}

function isNegatedEquality(kind: number): boolean {
  return kind === ts.SyntaxKind.ExclamationEqualsEqualsToken || kind === ts.SyntaxKind.ExclamationEqualsToken;
}

export type { AccessExpression };
export {
  findingAt,
  isAccess,
  isAssignmentOperator,
  isEqualityOperator,
  isIgnoredSource,
  isNegatedEquality,
  withoutParentheses,
};
