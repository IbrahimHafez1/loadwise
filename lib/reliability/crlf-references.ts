import { ts } from '../performance/engine/compiler.js';
import { walkNodes } from './walk.js';
import type { CheckerAdapter } from '../shared/types.js';
import type { Identifier, Node, SourceFile } from 'typescript';

interface Scan {
  readonly sourceFile: SourceFile;
  readonly checker: CheckerAdapter;
  readonly referencesByName: Map<string, Map<Node, Identifier[]>>;
  identifiersByName?: Map<string, Identifier[]>;
}

function identifierBinding(identifier: Identifier, checker: CheckerAdapter) {
  const parent = identifier.parent;
  return ts.isShorthandPropertyAssignment(parent) && parent.name === identifier
    ? checker.getShorthandAssignmentValueSymbol(parent)
    : checker.getSymbolAtLocation(identifier);
}

function identifiersByName(sourceFile: SourceFile): Map<string, Identifier[]> {
  const identifiers = new Map<string, Identifier[]>();
  walkNodes(sourceFile, (node) => {
    if (!ts.isIdentifier(node)) return;
    const sameName = identifiers.get(node.text);
    if (sameName) sameName.push(node);
    else identifiers.set(node.text, [node]);
  });
  return identifiers;
}

function indexReferencesByDeclaration(nameText: string, scan: Scan): Map<Node, Identifier[]> {
  const referencesByDeclaration = new Map<Node, Identifier[]>();
  const identifiers = (scan.identifiersByName ??= identifiersByName(scan.sourceFile));
  // Resolve each spelling only on demand. Separate declarations keep shadowed names apart.
  for (const node of identifiers.get(nameText) ?? []) {
    for (const binding of identifierBinding(node, scan.checker)?.declarations ?? []) {
      const matches = referencesByDeclaration.get(binding);
      if (matches) matches.push(node);
      else referencesByDeclaration.set(binding, [node]);
    }
  }
  return referencesByDeclaration;
}

function references(name: Identifier, declaration: Node, scope: Node, scan: Scan): Identifier[] {
  let referencesByDeclaration = scan.referencesByName.get(name.text);
  if (!referencesByDeclaration) {
    referencesByDeclaration = indexReferencesByDeclaration(name.text, scan);
    scan.referencesByName.set(name.text, referencesByDeclaration);
  }
  return (referencesByDeclaration.get(declaration) ?? []).filter(
    (node) => node !== name && node.pos >= scope.pos && node.end <= scope.end,
  );
}

export { identifierBinding, references };
export type { Scan };
