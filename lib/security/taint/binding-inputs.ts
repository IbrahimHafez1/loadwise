import { ts } from '../../performance/engine/compiler.js';
import type { BinaryExpression, BindingElement, Declaration, Expression, Node } from 'typescript';
import type { CheckerAdapter } from '../../shared/types.js';

function staticName(node: Node | undefined) {
  if (node && (ts.isIdentifier(node) || ts.isStringLiteralLike(node) || ts.isNumericLiteral(node))) return node.text;
}

function usesUndefined(value: Expression, checker: CheckerAdapter) {
  const node = ts.skipOuterExpressions(value);
  if (ts.isVoidExpression(node)) return true;
  if (!ts.isIdentifier(node) || node.text !== 'undefined') return false;
  const declarations = checker.getSymbolAtLocation(node)?.declarations;
  return !declarations?.length || declarations.every((declaration) => declaration.getSourceFile().isDeclarationFile);
}

// Only select the default when the literal itself establishes that the field is absent or undefined.
function selectedBindingDefault(element: BindingElement, checker: CheckerAdapter) {
  if (!element.initializer || !ts.isObjectBindingPattern(element.parent)) return;
  const declaration = element.parent.parent;
  if (!ts.isVariableDeclaration(declaration) || !declaration.initializer) return;
  const object = ts.skipOuterExpressions(declaration.initializer);
  const name = staticName(element.propertyName ?? element.name);
  if (!name || name in Object.prototype || !ts.isObjectLiteralExpression(object)) return;
  for (let index = object.properties.length - 1; index >= 0; index--) {
    const property = object.properties[index];
    if (!staticName(property.name)) return;
    if (staticName(property.name) === name)
      return ts.isPropertyAssignment(property) && usesUndefined(property.initializer, checker)
        ? element.initializer
        : undefined;
  }
  return element.initializer;
}

interface BindingWrite {
  assignment: BinaryExpression;
  field: string;
}

const writesByChecker = new WeakMap<CheckerAdapter, WeakMap<Node, Map<Node, BindingWrite[]>>>();

// Index direct object destructuring writes in this block once. A sibling branch, callback or
// later statement cannot establish the value used at this site.
function bindingWritesBefore(declaration: Declaration, use: Node, checker: CheckerAdapter) {
  const block = ts.findAncestor(use, (node) => ts.isBlock(node) || ts.isSourceFile(node));
  if (!block) return [];
  let scopes = writesByChecker.get(checker);
  if (!scopes) writesByChecker.set(checker, (scopes = new WeakMap()));
  let writes = scopes.get(block);
  if (!writes) {
    writes = new Map();
    for (const statement of block.statements) {
      if (!ts.isExpressionStatement(statement)) continue;
      const assignment = ts.skipOuterExpressions(statement.expression);
      if (
        !ts.isBinaryExpression(assignment) ||
        assignment.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
        !ts.isObjectLiteralExpression(assignment.left)
      )
        continue;
      for (const property of assignment.left.properties) {
        const field = staticName(property.name);
        const symbol = ts.isShorthandPropertyAssignment(property)
          ? checker.getShorthandAssignmentValueSymbol(property)
          : ts.isPropertyAssignment(property) && ts.isIdentifier(property.initializer)
            ? checker.getSymbolAtLocation(property.initializer)
            : undefined;
        const target = symbol?.valueDeclaration;
        if (!target || field === undefined) continue;
        const entries = writes.get(target) ?? [];
        entries.push({ assignment, field });
        writes.set(target, entries);
      }
    }
    scopes.set(block, writes);
  }
  return (writes.get(declaration) ?? []).filter(({ assignment }) => assignment.end <= use.pos);
}

export { bindingWritesBefore, selectedBindingDefault, usesUndefined };
