import ts from 'typescript';
import type { ExportDeclaration, ExportSpecifier, SourceFile, Statement } from 'typescript';
import type { FixChange } from '../../shared/types.js';
import { hasModifier } from '../quality/modifiers.js';
import type { ExportedName } from '../types/module-usage.js';
import { bindingNames } from './module-usage-dynamic.js';

type NamedExportList = ExportDeclaration & { exportClause: ts.NamedExports };

interface NamedExports {
  lists: NamedExportList[];
  names: Set<string>;
}

function isLocalNamedExportList(statement: Statement): statement is NamedExportList {
  if (!ts.isExportDeclaration(statement) || statement.moduleSpecifier || statement.isTypeOnly) return false;
  const clause = statement.exportClause;
  return Boolean(clause && ts.isNamedExports(clause) && clause.elements.length >= 2);
}

// Exporting an imported value can keep that import alive in TypeScript's output.
function localRuntimeBindingNames(statement: Statement): string[] {
  if (hasModifier(statement, ts.SyntaxKind.DeclareKeyword)) return [];
  if (ts.isVariableStatement(statement))
    return statement.declarationList.declarations.flatMap(({ name }) =>
      bindingNames(name).map((binding) => binding.text),
    );
  if (!ts.isClassDeclaration(statement) && !(ts.isFunctionDeclaration(statement) && statement.body)) return [];
  return statement.name ? [statement.name.text] : [];
}

function canRemoveEntry({ name, propertyName, isTypeOnly }: ExportSpecifier): boolean {
  return !propertyName && !isTypeOnly && ts.isIdentifier(name);
}

export function recordLocalNamedExports(
  statements: readonly Statement[],
  declarationByLocal: Map<string, { name: string; statement: Statement }>,
): NamedExports {
  const lists = statements.filter(isLocalNamedExportList);
  const names = new Set<string>();
  if (!lists.length) return { lists, names };
  const runtimeBindings = new Set(statements.flatMap(localRuntimeBindingNames));
  for (const statement of lists) {
    for (const entry of statement.exportClause.elements) {
      const { text } = entry.name;
      if (!canRemoveEntry(entry) || !runtimeBindings.has(text) || declarationByLocal.has(text)) continue;
      declarationByLocal.set(text, { name: text, statement });
      names.add(text);
    }
  }
  return { lists, names };
}

function removeEntry(
  sourceFile: SourceFile,
  elements: readonly ExportSpecifier[],
  index: number,
): Pick<FixChange, 'line' | 'before' | 'after'> | undefined {
  const entry = elements[index];
  const next = elements[index + 1];
  const start = next ? entry.getStart(sourceFile) : elements[index - 1].end;
  const end = next ? next.getStart(sourceFile) : entry.end;
  const separator = next
    ? sourceFile.text.slice(entry.end, end)
    : sourceFile.text.slice(start, entry.getStart(sourceFile));
  if (!/^\s*,\s*$/.test(separator)) return undefined;
  const { line } = sourceFile.getLineAndCharacterOfPosition(start);
  if (sourceFile.getLineAndCharacterOfPosition(end).line !== line) return undefined;
  const lineStart = sourceFile.getPositionOfLineAndCharacter(line, 0);
  const nextLine = sourceFile.getLineStarts()[line + 1] ?? sourceFile.text.length;
  const before = sourceFile.text.slice(lineStart, nextLine).replace(/[\r\n]+$/, '');
  return { line: line + 1, before, after: before.slice(0, start - lineStart) + before.slice(end - lineStart) };
}

export function recordLocalNamedExportFixes(
  sourceFile: SourceFile,
  file: string,
  { lists, names }: NamedExports,
  usedInModule: ReadonlySet<string>,
  exports: ExportedName[],
): void {
  // Leaving another entry in the list preserves the module marker.
  for (const {
    exportClause: { elements },
  } of lists) {
    for (const [index, entry] of elements.entries()) {
      if (!canRemoveEntry(entry) || !names.has(entry.name.text) || !usedInModule.has(entry.name.text)) continue;
      const edit = removeEntry(sourceFile, elements, index);
      const exported = exports.find(({ name }) => name === entry.name.text);
      if (!edit || !exported) continue;
      exported.runtime = true;
      exported.makePrivate = { file, ...edit };
    }
  }
}
