import { isDefaultLibrary, ts } from '../performance/engine/compiler.js';
import { isUnshadowedGlobal, staticMemberName, symbolOf } from '../shared/analysis/ast-semantics.js';
import { outermostWrapper } from './resource-leaks.js';
import { walkNodes } from './walk.js';
import type { CheckerAdapter, Finding, SymbolAdapter, TextEdit } from '../shared/types.js';
import type { SourceFile, StringLiteralLike } from 'typescript';

const throwStringPlan = Symbol('throwStringPlan');

interface ThrowStringFinding extends Finding {
  [throwStringPlan]?: { source: string; edit: TextEdit };
}

const errorName = 'Error';
const globalNames = new Set(['globalThis', 'global', 'window', 'self']);
const globalErrorWrites = new WeakMap<CheckerAdapter, WeakMap<SourceFile, boolean>>();

function hasGlobalErrorWrite(sourceFile: SourceFile, checker: CheckerAdapter, expected: SymbolAdapter): boolean {
  let byFile = globalErrorWrites.get(checker);
  if (!byFile) globalErrorWrites.set(checker, (byFile = new WeakMap()));
  const cached = byFile.get(sourceFile);
  if (cached !== undefined) return cached;

  let changed = false;
  walkNodes(sourceFile, (node) => {
    if (!ts.isIdentifier(node)) return;
    if (node.text === errorName && ts.isAssignmentTarget(node) && symbolOf(node, checker) === expected) {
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
  byFile.set(sourceFile, changed);
  return changed;
}

function planThrownString(literal: StringLiteralLike, checker: CheckerAdapter): TextEdit | undefined {
  if (ts.findAncestor(literal, ts.isWithStatement)) return;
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
  const sourceFile = literal.getSourceFile();
  if (hasGlobalErrorWrite(sourceFile, checker, constructor)) return;
  return { start: literal.getStart(sourceFile), end: literal.end, text: `new Error(${literal.getText(sourceFile)})` };
}

export { planThrownString, throwStringPlan };
export type { ThrowStringFinding };
