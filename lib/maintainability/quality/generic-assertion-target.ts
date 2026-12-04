import ts from 'typescript';
import { walkNodes } from '../analysis/walk.js';
import { originalProgram } from '../site-fixes/isolated-program.js';
import type { Node } from 'typescript';

// Inner declarations come first, so a shadowing type parameter wins over an outer one with the same name.
function enclosingTypeParameters(node: Node): Map<string, ts.TypeParameterDeclaration> {
  const parameters = new Map<string, ts.TypeParameterDeclaration>();
  for (let ancestor: Node | undefined = node.parent; ancestor; ancestor = ancestor.parent) {
    if (!ts.isFunctionLike(ancestor) && !ts.isClassLike(ancestor) && !ts.isInterfaceDeclaration(ancestor)) continue;
    for (const parameter of ancestor.typeParameters ?? []) {
      if (!parameters.has(parameter.name.text)) parameters.set(parameter.name.text, parameter);
    }
  }
  return parameters;
}

function mentionsTypeParameter(typeNode: ts.TypeNode, typeParameterNames: ReadonlyMap<string, unknown>): boolean {
  if (typeParameterNames.size === 0) return false;
  let found = false;
  walkNodes(typeNode, (node) => {
    if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) && typeParameterNames.has(node.typeName.text)) {
      found = true;
    }
  });
  return found;
}

// The checker resolves `(unknown)` and aliases of unknown/any to the intrinsic types themselves. An unresolved name
// (an import, since the file is checked alone) becomes the separate error type, so it still counts as a constraint.
function hasMeaningfulConstraint(parameter: ts.TypeParameterDeclaration): boolean {
  const constraint = parameter.constraint;
  if (constraint === undefined) return false;
  const checker = originalProgram(parameter.getSourceFile()).getTypeChecker();
  const constraintType = checker.getTypeFromTypeNode(constraint);
  return constraintType !== checker.getUnknownType() && constraintType !== checker.getAnyType();
}

function isBareConstrainedTypeParameter(
  typeNode: ts.TypeNode,
  parameters: ReadonlyMap<string, ts.TypeParameterDeclaration>,
): boolean {
  if (!ts.isTypeReferenceNode(typeNode) || typeNode.typeArguments || !ts.isIdentifier(typeNode.typeName)) return false;
  const parameter = parameters.get(typeNode.typeName.text);
  return parameter !== undefined && hasMeaningfulConstraint(parameter);
}

function assertedValue(node: ts.AsExpression | ts.TypeAssertion): ts.Expression {
  let value: ts.Expression = node.expression;
  while (ts.isParenthesizedExpression(value) || ts.isAsExpression(value) || ts.isTypeAssertionExpression(value)) {
    value = value.expression;
  }
  return value;
}

// A value whose own type is generic (another type parameter, `T[K]` and so on) cannot be cast to a different
// type parameter directly, whatever their constraints. The file is checked alone, so imported types stay
// unresolved and only locally provable generic values are recognized.
function hasGenericSourceType(node: ts.AsExpression | ts.TypeAssertion): boolean {
  const checker = originalProgram(node.getSourceFile()).getTypeChecker();
  const sourceType = checker.getTypeAtLocation(assertedValue(node));
  return containsInstantiableType(sourceType);
}

function containsInstantiableType(type: ts.Type): boolean {
  if (type.isUnionOrIntersection()) return type.types.some(containsInstantiableType);
  return (type.flags & ts.TypeFlags.Instantiable) !== 0;
}

// TypeScript cannot relate a value to a composite target such as `Partial<Row>`, so the double cast is the standard
// workaround there. An unconstrained bare `T` checks nothing either way. A plain `as T` to a constrained type
// parameter is checked against the constraint, so going through unknown throws that check away, unless the value is
// itself generic.
export function targetsEnclosingTypeParameter(node: Node): boolean {
  if (!ts.isAsExpression(node) && !ts.isTypeAssertionExpression(node)) return false;
  const parameters = enclosingTypeParameters(node);
  if (isBareConstrainedTypeParameter(node.type, parameters)) return hasGenericSourceType(node);
  return mentionsTypeParameter(node.type, parameters);
}
