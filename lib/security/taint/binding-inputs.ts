import { effectiveProperty, isUnshadowedGlobal, staticPropertyName } from '../../shared/analysis/ast-semantics.js';
import { ts } from '../../performance/engine/compiler.js';
import type { BinaryExpression, BindingElement, Declaration, Expression, Node } from 'typescript';
import type { CheckerAdapter } from '../../shared/types.js';

function usesUndefined(value: Expression, checker: CheckerAdapter) {
  const node = ts.skipOuterExpressions(value);
  return ts.isVoidExpression(node) || isUnshadowedGlobal(node, 'undefined', checker);
}

// Only select the default when the literal itself establishes that the field is absent or undefined.
function selectedBindingDefault(element: BindingElement, checker: CheckerAdapter) {
  if (!element.initializer || !ts.isObjectBindingPattern(element.parent)) return;
  const declaration = element.parent.parent;
  if (!ts.isVariableDeclaration(declaration) || !declaration.initializer) return;
  const object = ts.skipOuterExpressions(declaration.initializer);
  const key = element.propertyName ?? element.name;
  if (ts.isObjectBindingPattern(key) || ts.isArrayBindingPattern(key) || !ts.isObjectLiteralExpression(object)) return;
  const name = staticPropertyName(key);
  if (!name) return;
  const property = effectiveProperty(object, name, { guardSpreadGetters: true });
  if (property === 'unknown') return;
  if (property)
    return ts.isPropertyAssignment(property) && usesUndefined(property.initializer, checker)
      ? element.initializer
      : undefined;
  if (
    name in Object.prototype ||
    object.properties.some((entry) => ts.isPropertyAssignment(entry) && staticPropertyName(entry.name) === '__proto__')
  )
    return;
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
        const field = staticPropertyName(property.name);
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
