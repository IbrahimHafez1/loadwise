import ts from 'typescript';
import { walkNodes } from '../analysis/walk.js';
import { isDirectFocusedTestModifier } from '../quality/type-safety-hygiene.js';
import { originalProgram } from './isolated-program.js';
import type { SiteFixBuilder, SiteFixInput } from '../../shared/types.js';

const escapedBindings = new WeakMap<ts.SourceFile, ReadonlySet<ts.Symbol>>();
const registrationMembers = new Set([
  'test',
  'it',
  'describe',
  'suite',
  'only',
  'skip',
  'todo',
  'concurrent',
  'sequential',
  'each',
  'fails',
]);

function referenceBinding(node: ts.Node, checker: ts.TypeChecker): ts.Symbol | undefined {
  if (ts.isIdentifier(node)) {
    return ts.isShorthandPropertyAssignment(node.parent)
      ? checker.getShorthandAssignmentValueSymbol(node.parent)
      : checker.getSymbolAtLocation(node);
  }
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isOuterExpression(node))
    return referenceBinding(node.expression, checker);
}

function baseBinding(node: ts.Node, checker: ts.TypeChecker): ts.Symbol | undefined {
  let binding = referenceBinding(node, checker);
  while (binding) {
    const declaration = binding.valueDeclaration;
    if (!declaration || !ts.isVariableDeclaration(declaration) || !declaration.initializer) break;
    if (!ts.isVariableDeclarationList(declaration.parent) || !(declaration.parent.flags & ts.NodeFlags.Const)) break;
    const source = referenceBinding(declaration.initializer, checker);
    const origin = source?.declarations?.[0];
    // Earlier declarations keep this proof local, and each step in a chain moves backward.
    if (!origin || origin.getSourceFile() !== declaration.getSourceFile() || origin.pos >= declaration.pos) break;
    binding = source;
  }
  return binding;
}

function isRegistrationMember(node: ts.Node): boolean {
  if (ts.isPropertyAccessExpression(node)) return registrationMembers.has(node.name.text);
  return (
    ts.isElementAccessExpression(node) &&
    ts.isStringLiteralLike(node.argumentExpression) &&
    registrationMembers.has(node.argumentExpression.text)
  );
}

function registrationReference(node: ts.Node): ts.Node {
  const parent = node.parent;
  if (parent && 'expression' in parent && parent.expression === node) {
    if (ts.isOuterExpression(parent) || isRegistrationMember(parent)) return registrationReference(parent);
  }
  return node;
}

function isTrackedUse(node: ts.Identifier, binding: ts.Symbol, checker: ts.TypeChecker): boolean {
  const declaration = checker.getSymbolAtLocation(node)?.declarations?.find((site) => site === node.parent);
  if (!ts.isShorthandPropertyAssignment(node.parent) && ts.getNameOfDeclaration(declaration) === node) return true;
  const use = registrationReference(node);
  const { parent } = use;
  if (ts.isCallExpression(parent) && parent.expression === use) return true;
  // Follow direct const aliases only, leaving storage and passed values outside the proof.
  return (
    ts.isVariableDeclaration(parent) &&
    parent.initializer === use &&
    ts.skipOuterExpressions(use) === node &&
    baseBinding(parent.name, checker) === binding
  );
}

function runnerEscapes(receiver: ts.Expression, sourceFile: ts.SourceFile): boolean {
  const checker = originalProgram(sourceFile).getTypeChecker();
  const binding = baseBinding(receiver, checker);
  if (!binding) return true;
  let escaped = escapedBindings.get(sourceFile);
  if (!escaped) {
    const escapes = new Set<ts.Symbol>();
    walkNodes(sourceFile, (node) => {
      if (!ts.isIdentifier(node)) return;
      const symbol = baseBinding(node, checker);
      if (symbol && !escapes.has(symbol) && !isTrackedUse(node, symbol, checker)) escapes.add(symbol);
    });
    escapedBindings.set(sourceFile, escapes);
    escaped = escapes;
  }
  return escaped.has(binding);
}

function focusedTestFix({ node, sourceFile }: SiteFixInput) {
  if (!node || !sourceFile) return;
  const findingStart = node.getStart(sourceFile);
  const modifier = ts.findAncestor(
    node,
    (candidate): candidate is ts.PropertyAccessExpression =>
      candidate.getStart(sourceFile) === findingStart && isDirectFocusedTestModifier(candidate),
  );
  if (!modifier || sourceFile.text.slice(modifier.expression.end, modifier.end) !== '.only') return;
  if (runnerEscapes(modifier.expression, sourceFile)) return;
  return {
    edits: [{ start: modifier.expression.end, end: modifier.end, text: '' }],
    note: 'This test or suite will run with the other selected tests.',
  };
}

const builders: Record<string, SiteFixBuilder> = { 'focused-test-committed': focusedTestFix };

export default builders;
