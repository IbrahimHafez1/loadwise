import { ts } from '../performance/engine/compiler.js';
import { walkNodes } from './walk.js';
import { unwrapExpression } from '../shared/analysis/ast-semantics.js';
import type { CheckerAdapter } from '../shared/types.js';
import type {
  ArrowFunction,
  Expression,
  FunctionDeclaration,
  FunctionExpression,
  Identifier,
  Node,
  ParameterDeclaration,
  ReturnStatement,
  SourceFile,
  VariableDeclaration,
} from 'typescript';

type LocalFunction = ArrowFunction | FunctionDeclaration | FunctionExpression;

interface Scan {
  readonly sourceFile: SourceFile;
  readonly checker: CheckerAdapter;
  readonly referencesByName: Map<string, Map<Node, Identifier[]>>;
  identifiersByName?: Map<string, Identifier[]>;
}

// The node whose parent shows how a value is used, past parentheses, `as`, `!` and `satisfies`.
function outermost(node: Node): Node {
  let current = node;
  while (
    ts.isParenthesizedExpression(current.parent) ||
    ts.isAsExpression(current.parent) ||
    ts.isNonNullExpression(current.parent) ||
    ts.isSatisfiesExpression(current.parent) ||
    ts.isTypeAssertionExpression(current.parent)
  )
    current = current.parent;
  return current;
}

// `await using` carries the const flag too.
function isConstDeclaration(declaration: VariableDeclaration): boolean {
  return (
    ts.isVariableDeclarationList(declaration.parent) &&
    (declaration.parent.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const
  );
}

function identifierBinding(identifier: Identifier, checker: CheckerAdapter) {
  const parent = identifier.parent;
  return ts.isShorthandPropertyAssignment(parent) && parent.name === identifier
    ? checker.getShorthandAssignmentValueSymbol(parent)
    : checker.getSymbolAtLocation(identifier);
}

function constInitializer(identifier: Identifier, checker: CheckerAdapter): Expression | undefined {
  const declaration = identifierBinding(identifier, checker)?.declarations?.[0];
  return declaration && ts.isVariableDeclaration(declaration) && isConstDeclaration(declaration)
    ? declaration.initializer
    : undefined;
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

function addBindingReference(referencesByDeclaration: Map<Node, Identifier[]>, binding: Node, node: Identifier): void {
  const matches = referencesByDeclaration.get(binding);
  if (matches) matches.push(node);
  else referencesByDeclaration.set(binding, [node]);
}

function indexReferencesByDeclaration(name: string, scan: Scan): Map<Node, Identifier[]> {
  const referencesByDeclaration = new Map<Node, Identifier[]>();
  const identifiers = (scan.identifiersByName ??= identifiersByName(scan.sourceFile));
  // Resolve each spelling only on demand. Separate declarations keep shadowed names apart.
  for (const node of identifiers.get(name) ?? []) {
    for (const binding of identifierBinding(node, scan.checker)?.declarations ?? []) {
      addBindingReference(referencesByDeclaration, binding, node);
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

function isWritten(reference: Node): boolean {
  return ts.isAssignmentTarget(outermost(reference));
}

function isFunctionValue(node: Node | undefined): node is ArrowFunction | FunctionExpression {
  return node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));
}

// An inline callback, or a function declared in this file that a name refers to.
function localFunction(expression: Expression | undefined, scan: Scan): LocalFunction | undefined {
  const value = unwrapExpression(expression);
  if (!value) return;
  if (isFunctionValue(value)) return value;
  if (!ts.isIdentifier(value)) return;
  const declarations = scan.checker.getSymbolAtLocation(value)?.declarations ?? [];
  for (const declaration of declarations) {
    if (declaration.getSourceFile().fileName !== scan.sourceFile.fileName) return;
    if (ts.isFunctionDeclaration(declaration) && declaration.body) {
      if (declaration.name && references(declaration.name, declaration, scan.sourceFile, scan).some(isWritten)) return;
      return declaration;
    }
    if (ts.isVariableDeclaration(declaration) && isConstDeclaration(declaration)) {
      const initializer = unwrapExpression(declaration.initializer);
      return isFunctionValue(initializer) ? initializer : undefined;
    }
  }
}

function runtimeParameters(fn: LocalFunction): readonly ParameterDeclaration[] {
  const first = fn.parameters[0];
  return first && ts.isIdentifier(first.name) && first.name.text === 'this' ? fn.parameters.slice(1) : fn.parameters;
}

function blockHasReturnOrThrow(root: Node): boolean {
  let found = false;
  const visit = (node: Node): void => {
    if (found || ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node) || ts.isThrowStatement(node)) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(root, visit);
  return found;
}

function hasAbruptFinallyOverride(returnNode: ReturnStatement, fn: LocalFunction): boolean {
  let current: Node | undefined = returnNode.parent;
  while (current && current !== fn) {
    const parent: Node | undefined = current.parent;
    if (
      parent &&
      ts.isTryStatement(parent) &&
      parent.finallyBlock &&
      (current === parent.tryBlock || current === parent.catchClause) &&
      blockHasReturnOrThrow(parent.finallyBlock)
    ) {
      return true;
    }
    current = parent;
  }
  return false;
}

export {
  constInitializer,
  hasAbruptFinallyOverride,
  identifierBinding,
  isConstDeclaration,
  isFunctionValue,
  isWritten,
  localFunction,
  outermost,
  references,
  runtimeParameters,
};
export type { LocalFunction, Scan };
