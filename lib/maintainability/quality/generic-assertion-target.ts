import ts from 'typescript';
import { walkNodes } from '../analysis/walk.js';
import type { Node } from 'typescript';

function enclosingTypeParameterNames(node: Node): Set<string> {
  const names = new Set<string>();
  for (let ancestor: Node | undefined = node.parent; ancestor; ancestor = ancestor.parent) {
    if (!ts.isFunctionLike(ancestor) && !ts.isClassLike(ancestor) && !ts.isInterfaceDeclaration(ancestor)) continue;
    for (const parameter of ancestor.typeParameters ?? []) names.add(parameter.name.text);
  }
  return names;
}

function mentionsTypeParameter(typeNode: ts.TypeNode, typeParameterNames: Set<string>): boolean {
  if (typeParameterNames.size === 0) return false;
  let found = false;
  walkNodes(typeNode, (node) => {
    if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) && typeParameterNames.has(node.typeName.text)) {
      found = true;
    }
  });
  return found;
}

// TypeScript cannot relate a value to an in-scope type parameter, so the double cast is the standard workaround there.
export function targetsEnclosingTypeParameter(node: Node): boolean {
  if (!ts.isAsExpression(node) && !ts.isTypeAssertionExpression(node)) return false;
  return mentionsTypeParameter(node.type, enclosingTypeParameterNames(node));
}
