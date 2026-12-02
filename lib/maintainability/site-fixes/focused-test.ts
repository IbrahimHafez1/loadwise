import ts from 'typescript';
import { walkNodes } from '../analysis/walk.js';
import { isDirectFocusedTestModifier, nodeTestImportIdentity } from '../quality/type-safety-hygiene.js';
import { originalProgram } from './isolated-program.js';
import type { SiteFixBuilder, SiteFixInput } from '../../shared/types.js';

type RunnerIdentity = ts.Symbol | 'node-test' | 'node-suite';
type RunnerReference = RunnerIdentity | 'node-test-object';

const escapedBindings = new WeakMap<ts.SourceFile, ReadonlySet<RunnerIdentity>>();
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
    if (ts.isExportSpecifier(node.parent)) return checker.getExportSpecifierLocalTargetSymbol(node.parent);
    return ts.isShorthandPropertyAssignment(node.parent)
      ? checker.getShorthandAssignmentValueSymbol(node.parent)
      : checker.getSymbolAtLocation(node);
  }
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isOuterExpression(node))
    return referenceBinding(node.expression, checker);
}

function isDirectExport(declaration: ts.Declaration | undefined): boolean {
  if (!declaration || !ts.isVariableDeclaration(declaration)) return false;
  const statement = declaration.parent.parent;
  return (
    ts.isVariableStatement(statement) &&
    Boolean(ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword))
  );
}

function memberName(node: ts.Node): string | undefined {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression))
    return node.argumentExpression.text;
}

function earlierConstInitializer(binding: ts.Symbol, checker: ts.TypeChecker): ts.Expression | undefined {
  const declaration = binding.valueDeclaration;
  if (
    !declaration ||
    !ts.isVariableDeclaration(declaration) ||
    !declaration.initializer ||
    !ts.isVariableDeclarationList(declaration.parent) ||
    !(declaration.parent.flags & ts.NodeFlags.Const)
  )
    return;
  const origin = referenceBinding(declaration.initializer, checker)?.declarations?.[0];
  // Earlier declarations keep this proof local, and each step in a chain moves backward.
  if (origin && origin.getSourceFile() === declaration.getSourceFile() && origin.pos < declaration.pos)
    return declaration.initializer;
}

function runnerReference(node: ts.Node, checker: ts.TypeChecker): RunnerReference | undefined {
  let reference = ts.skipOuterExpressions(node);
  let selectsSuite = false;
  let wholeObject = true;
  while (true) {
    if (ts.isPropertyAccessExpression(reference) || ts.isElementAccessExpression(reference)) {
      const name = memberName(reference);
      // test.test and test.it are self-aliases. Otherwise the member closest to the runner determines its kind.
      if (name !== 'test' && name !== 'it') {
        selectsSuite = name === 'describe' || name === 'suite';
        wholeObject = false;
      }
      reference = ts.skipOuterExpressions(reference.expression);
      continue;
    }
    const binding = referenceBinding(reference, checker);
    if (!binding) return;
    const initializer = earlierConstInitializer(binding, checker);
    if (initializer) {
      reference = ts.skipOuterExpressions(initializer);
      continue;
    }
    const identity = nodeTestImportIdentity(binding, checker) ?? binding;
    if (identity !== 'node-test') return identity;
    if (selectsSuite) return 'node-suite';
    return wholeObject ? 'node-test-object' : identity;
  }
}

function runnerIdentity(reference: RunnerReference): RunnerIdentity {
  return reference === 'node-test-object' ? 'node-test' : reference;
}

function isRegistrationMember(node: ts.Node): boolean {
  const name = memberName(node);
  return name !== undefined && registrationMembers.has(name);
}

function registrationReference(node: ts.Node): ts.Node {
  const parent = node.parent;
  if (parent && 'expression' in parent && parent.expression === node) {
    if (ts.isOuterExpression(parent) || isRegistrationMember(parent)) return registrationReference(parent);
  }
  return node;
}

function isTrackedUse(node: ts.Identifier, use: ts.Node, runner: RunnerReference, checker: ts.TypeChecker): boolean {
  const declaration = checker.getSymbolAtLocation(node)?.declarations?.find((site) => site === node.parent);
  if (ts.isExportSpecifier(node.parent)) return false;
  if (!ts.isShorthandPropertyAssignment(node.parent) && ts.getNameOfDeclaration(declaration) === node)
    return !isDirectExport(declaration);
  const { parent } = use;
  if (ts.isCallExpression(parent) && parent.expression === use) return true;
  // Follow direct const aliases only, leaving storage and passed values outside the proof.
  return (
    ts.isVariableDeclaration(parent) &&
    !isDirectExport(parent) &&
    parent.initializer === use &&
    (ts.skipOuterExpressions(use) === node || runner === 'node-test-object') &&
    runnerReference(parent.name, checker) === runner
  );
}

function runnerEscapes(receiver: ts.Expression, sourceFile: ts.SourceFile): boolean {
  const checker = originalProgram(sourceFile).getTypeChecker();
  const reference = runnerReference(receiver, checker);
  if (!reference) return true;
  const identity = runnerIdentity(reference);
  let escaped = escapedBindings.get(sourceFile);
  if (!escaped) {
    const escapes = new Set<RunnerIdentity>();
    walkNodes(sourceFile, (node) => {
      if (!ts.isIdentifier(node)) return;
      const use = registrationReference(node);
      const member = ts.skipOuterExpressions(use);
      const changesMember = ts.isAssignmentTarget(use) || ts.isDeleteExpression(use.parent);
      // Assigning to test.describe changes a member of test; test.describe.only changes the suite runner.
      const target =
        changesMember && (ts.isPropertyAccessExpression(member) || ts.isElementAccessExpression(member))
          ? member.expression
          : use;
      const runner = runnerReference(target, checker);
      if (!runner || isTrackedUse(node, use, runner, checker)) return;
      escapes.add(runnerIdentity(runner));
      // Passing the callable test object also exposes its shared describe and suite properties.
      if (runner === 'node-test-object' && !changesMember) escapes.add('node-suite');
    });
    escapedBindings.set(sourceFile, escapes);
    escaped = escapes;
  }
  return escaped.has(identity);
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
