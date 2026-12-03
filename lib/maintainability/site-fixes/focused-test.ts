import ts from 'typescript';
import { walkNodes } from '../analysis/walk.js';
import {
  isDirectFocusedTestModifier,
  nodeTestImportIdentity,
  requiredRunnerModuleCall,
  vitestRunnerImportIdentity,
} from '../quality/type-safety-hygiene.js';
import type { VitestRunnerIdentity } from '../quality/type-safety-hygiene.js';
import { originalProgram } from './isolated-program.js';
import { sourceHash } from '../../shared/fix/fix-source-snapshot.js';
import type { SiteFixBuilder, SiteFixInput } from '../../shared/types.js';

type RunnerIdentity = ts.Symbol | 'node-test' | 'node-suite' | VitestRunnerIdentity | 'vitest-module';
type NodeSuiteSlot = 'node-test.describe' | 'node-test.suite';
type RunnerReference = RunnerIdentity | NodeSuiteSlot | 'node-test-object';

interface RunnerEscapes {
  bindings: ReadonlySet<RunnerIdentity>;
  suiteReplacements: ReadonlyMap<NodeSuiteSlot, number>;
}

const escapedBindings = new WeakMap<ts.SourceFile, RunnerEscapes>();
const snapshotHashes = new WeakMap<ts.SourceFile, string>();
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

function nodeSuiteSlot(name: string | undefined): NodeSuiteSlot | undefined {
  if (name === 'describe' || name === 'suite') return `node-test.${name}`;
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
  let suiteSlot: NodeSuiteSlot | undefined;
  let firstMember: string | undefined;
  let wholeObject = true;
  while (true) {
    if (ts.isPropertyAccessExpression(reference) || ts.isElementAccessExpression(reference)) {
      const name = memberName(reference);
      firstMember = name;
      // test.test and test.it are self-aliases. Otherwise the member closest to the runner determines its kind.
      if (name !== 'test' && name !== 'it') {
        suiteSlot = nodeSuiteSlot(name);
        wholeObject = false;
      }
      reference = ts.skipOuterExpressions(reference.expression);
      continue;
    }
    if (ts.isCallExpression(reference) && requiredRunnerModuleCall(reference, checker) === 'node:test')
      return suiteSlot ?? (wholeObject ? 'node-test-object' : 'node-test');
    const binding = referenceBinding(reference, checker);
    if (!binding) return;
    const initializer = earlierConstInitializer(binding, checker);
    if (initializer) {
      reference = ts.skipOuterExpressions(initializer);
      continue;
    }
    const identity =
      nodeTestImportIdentity(binding, checker) ?? vitestRunnerImportIdentity(binding, firstMember, checker) ?? binding;
    if (identity !== 'node-test') return identity;
    if (suiteSlot) return suiteSlot;
    return wholeObject ? 'node-test-object' : identity;
  }
}

function runnerIdentity(reference: RunnerReference): RunnerIdentity {
  if (reference === 'node-test-object') return 'node-test';
  if (reference === 'node-test.describe' || reference === 'node-test.suite') return 'node-suite';
  return reference;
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

function isLocalRequireBinding(node: ts.Node): boolean {
  if (!ts.isVariableDeclaration(node) || isDirectExport(node) || !(node.parent.flags & ts.NodeFlags.Const))
    return false;
  const { name } = node;
  return (
    ts.isIdentifier(name) ||
    (ts.isObjectBindingPattern(name) &&
      name.elements.every((element) => ts.isIdentifier(element.name) && !element.dotDotDotToken))
  );
}

function isTrackedUse(
  node: ts.Identifier | ts.CallExpression,
  use: ts.Node,
  runner: RunnerReference,
  checker: ts.TypeChecker,
): boolean {
  if (ts.isIdentifier(node)) {
    const declaration = checker.getSymbolAtLocation(node)?.declarations?.find((site) => site === node.parent);
    if (ts.isExportSpecifier(node.parent)) return false;
    if (!ts.isShorthandPropertyAssignment(node.parent) && ts.getNameOfDeclaration(declaration) === node)
      return !isDirectExport(declaration);
  }
  const { parent } = use;
  if (ts.isCallExpression(parent) && parent.expression === use) return true;
  if (ts.isCallExpression(node) && ts.skipOuterExpressions(use) === node)
    return ts.isExpressionStatement(parent) || isLocalRequireBinding(parent);
  // Follow direct const aliases only, leaving storage and passed values outside the proof.
  return (
    ts.isVariableDeclaration(parent) &&
    !isDirectExport(parent) &&
    parent.initializer === use &&
    (ts.skipOuterExpressions(use) === node || runner === 'node-test-object') &&
    runnerReference(parent.name, checker) === runner
  );
}

function capturedChangedSuite(
  receiver: ts.Expression,
  checker: ts.TypeChecker,
  replacements: ReadonlyMap<NodeSuiteSlot, number>,
): boolean {
  // Qualified references always read the current slot. A destructured CommonJS import reads once.
  const declaration = referenceBinding(receiver, checker)?.declarations?.[0];
  if (!declaration || !ts.isBindingElement(declaration)) return false;
  const name = declaration.propertyName ?? declaration.name;
  const slot = ts.isIdentifier(name) || ts.isStringLiteralLike(name) ? nodeSuiteSlot(name.text) : undefined;
  const replacement = slot ? replacements.get(slot) : undefined;
  if (replacement === undefined) return false;
  const capture = ts.findAncestor(declaration, ts.isVariableStatement);
  return !capture || !ts.isSourceFile(capture.parent) || capture.end > replacement;
}

function runnerEscapes(receiver: ts.Expression, sourceFile: ts.SourceFile): boolean {
  const checker = originalProgram(sourceFile).getTypeChecker();
  const reference = runnerReference(receiver, checker);
  if (!reference) return true;
  const identity = runnerIdentity(reference);
  let escaped = escapedBindings.get(sourceFile);
  if (!escaped) {
    const bindings = new Set<RunnerIdentity>();
    const suiteReplacements = new Map<NodeSuiteSlot, number>();
    walkNodes(sourceFile, (node) => {
      if (
        !ts.isIdentifier(node) &&
        !(ts.isCallExpression(node) && requiredRunnerModuleCall(node, checker) === 'node:test')
      )
        return;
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
      bindings.add(runnerIdentity(runner));
      if (runner !== 'node-test-object') return;
      // Passing the callable object exposes the original suite runner. Replacing a slot affects
      // calls through that slot while a previously destructured suite keeps its original value.
      if (!changesMember) bindings.add('node-suite');
      else {
        const replaced = nodeSuiteSlot(memberName(member));
        if (!replaced) return;
        const statement = use.parent.parent;
        // Only a direct top-level replacement has a known order relative to a top-level capture.
        const position = ts.isExpressionStatement(statement) && statement.parent === sourceFile ? use.pos : 0;
        suiteReplacements.set(replaced, Math.min(position, suiteReplacements.get(replaced) ?? Infinity));
      }
    });
    escaped = { bindings, suiteReplacements };
    escapedBindings.set(sourceFile, escaped);
  }
  const { bindings, suiteReplacements } = escaped;
  return (
    bindings.has(identity) ||
    ((reference === 'node-test.describe' || reference === 'node-test.suite') && suiteReplacements.has(reference)) ||
    (identity === 'node-suite' && capturedChangedSuite(receiver, checker, suiteReplacements)) ||
    ((identity === 'vitest:test' || identity === 'vitest:suite') && bindings.has('vitest-module'))
  );
}

function focusedTestFix({ finding, node, sourceFile }: SiteFixInput) {
  if (typeof finding.file !== 'string' || !node || !sourceFile) return;
  const findingStart = node.getStart(sourceFile);
  const modifier = ts.findAncestor(
    node,
    (candidate): candidate is ts.PropertyAccessExpression =>
      candidate.getStart(sourceFile) === findingStart && isDirectFocusedTestModifier(candidate),
  );
  if (!modifier || sourceFile.text.slice(modifier.expression.end, modifier.end) !== '.only') return;
  if (runnerEscapes(modifier.expression, sourceFile)) return;
  let hash = snapshotHashes.get(sourceFile);
  if (!hash) {
    hash = sourceHash([sourceFile.text]);
    if (!hash) return;
    snapshotHashes.set(sourceFile, hash);
  }
  return {
    edits: [{ start: modifier.expression.end, end: modifier.end, text: '' }],
    sourceSnapshot: { files: [finding.file], hash },
    note: 'This test or suite will run with the other selected tests.',
  };
}

const builders: Record<string, SiteFixBuilder> = { 'focused-test-committed': focusedTestFix };

export default builders;
