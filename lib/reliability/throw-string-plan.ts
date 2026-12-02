import { isDefaultLibrary, ts } from '../performance/engine/compiler.js';
import { isUnshadowedGlobal, staticMemberName, symbolOf } from '../shared/analysis/ast-semantics.js';
import { outermostWrapper } from './resource-leaks.js';
import { walkNodes } from './walk.js';
import { sourceHash } from '../shared/fix/fix-source-snapshot.js';
import type {
  CheckerAdapter,
  Finding,
  FixSourceSnapshot,
  ProgramAdapter,
  SymbolAdapter,
  TextEdit,
} from '../shared/types.js';
import type { Node, SourceFile, StringLiteralLike } from 'typescript';

const throwStringPlan = Symbol('throwStringPlan');

interface ThrowStringFinding extends Finding {
  [throwStringPlan]?: { source: SourceFile; snapshot: FixSourceSnapshot; edit: TextEdit };
}

const errorName = 'Error';
const globalNames = new Set(['globalThis', 'global', 'window', 'self']);
const projectErrorSources = new WeakMap<ProgramAdapter, FixSourceSnapshot | undefined>();

function hasGlobalErrorWrite(sourceFile: SourceFile, checker: CheckerAdapter, expected: SymbolAdapter): boolean {
  let changed = false;
  walkNodes(sourceFile, (node) => {
    if (!ts.isIdentifier(node)) return;
    if (
      node.text === errorName &&
      ts.isAssignmentTarget(outermostWrapper(node)) &&
      symbolOf(node, checker) === expected
    ) {
      changed = true;
      return true;
    }
    if (!globalNames.has(node.text) || !isUnshadowedGlobal(node, node.text, checker)) return;
    const global = outermostWrapper(node);
    const access = global.parent;
    if (
      (ts.isPropertyAccessExpression(access) || ts.isElementAccessExpression(access)) &&
      access.expression === global
    ) {
      const member = staticMemberName(access);
      const value = outermostWrapper(access);
      changed =
        (member === errorName || member === undefined) &&
        (ts.isAssignmentTarget(value) || ts.isDeleteExpression(value.parent));
    } else {
      // Passing or aliasing the global object allows changes beyond a direct assignment.
      changed = true;
    }
    return changed;
  });
  return changed;
}

function safeProjectSources(program: ProgramAdapter, checker: CheckerAdapter, constructor: SymbolAdapter) {
  if (projectErrorSources.has(program)) return projectErrorSources.get(program);
  const sources = (program.getToolingSourceFiles?.() ?? program.getSourceFiles?.())?.filter(
    (source) => !source.isDeclarationFile && !/[\\/]node_modules[\\/]/i.test(source.fileName),
  );
  let snapshot: FixSourceSnapshot | undefined;
  if (sources?.length && !sources.some((source) => hasGlobalErrorWrite(source, checker, constructor))) {
    const hash = sourceHash(sources.map(({ text }) => text));
    if (hash) snapshot = { files: sources.map(({ fileName }) => fileName), hash };
  }
  projectErrorSources.set(program, snapshot);
  return snapshot;
}

function planThrownString(
  literal: StringLiteralLike,
  checker: CheckerAdapter,
  program: ProgramAdapter,
): ThrowStringFinding[typeof throwStringPlan] {
  // Replacing a literal inside a type assertion or satisfies expression can make it invalid.
  let operand: Node = literal;
  while (ts.isParenthesizedExpression(operand.parent)) operand = operand.parent;
  if (!ts.isThrowStatement(operand.parent) || ts.findAncestor(literal, ts.isWithStatement)) return;
  const constructor = checker.resolveName(errorName, literal, ts.SymbolFlags.Value, false);
  const declarations = constructor?.declarations;
  if (
    !constructor ||
    !declarations?.some((declaration) => isDefaultLibrary(checker, declaration.getSourceFile())) ||
    declarations.some(
      (declaration) =>
        !ts.isInterfaceDeclaration(declaration) && !isDefaultLibrary(checker, declaration.getSourceFile()),
    )
  )
    return;
  const source = literal.getSourceFile();
  const snapshot = safeProjectSources(program, checker, constructor);
  if (!snapshot?.files.includes(source.fileName)) return;
  return {
    source,
    snapshot,
    edit: { start: literal.getStart(source), end: literal.end, text: `new Error(${literal.getText(source)})` },
  };
}

export { planThrownString, throwStringPlan };
export type { ThrowStringFinding };
