import * as ts from 'typescript';
import type { FixChange } from '../types.js';

export interface ImportEdit {
  moduleSpecifier: string;
  named?: readonly string[];
  defaultName?: string;
  namespaceName?: string;
  isTypeOnly?: boolean;
}

interface ParsedImportLine {
  moduleSpecifier: string;
  named: string[];
  defaultName?: string;
  namespaceName?: string;
  isTypeOnly: boolean;
}

function parseImportStatement(statement: ts.ImportDeclaration): ParsedImportLine | undefined {
  if (!ts.isStringLiteral(statement.moduleSpecifier)) return;
  const moduleSpecifier = statement.moduleSpecifier.text;
  const clause = statement.importClause;
  // Leave declarations with attributes, comments, or a nonstandard phase intact. Only declarations represented losslessly
  // below may be formatted again.
  if (!clause || statement.attributes || statement.modifiers?.length || /\/[/*]/.test(statement.getText())) return;
  if (clause.phaseModifier !== undefined && clause.phaseModifier !== ts.SyntaxKind.TypeKeyword) return;
  const isTypeOnly = Boolean(clause.isTypeOnly);
  const defaultName = clause.name?.text;
  const named: string[] = [];
  let namespaceName: string | undefined;
  if (clause.namedBindings) {
    if (ts.isNamespaceImport(clause.namedBindings)) {
      namespaceName = clause.namedBindings.name.text;
    } else if (ts.isNamedImports(clause.namedBindings)) {
      for (const element of clause.namedBindings.elements) {
        const imported = element.propertyName
          ? `${element.propertyName.getText()} as ${element.name.text}`
          : element.name.text;
        named.push((element.isTypeOnly ? 'type ' : '') + imported);
      }
    }
  }
  return { moduleSpecifier, named, defaultName, namespaceName, isTypeOnly };
}

function formatImport(entry: ParsedImportLine): string {
  const prefix = entry.isTypeOnly ? 'import type ' : 'import ';
  const literal = /^[\w@./#:-]+$/.test(entry.moduleSpecifier)
    ? `'${entry.moduleSpecifier}'`
    : JSON.stringify(entry.moduleSpecifier);
  const parts: string[] = [];
  if (entry.defaultName) parts.push(entry.defaultName);
  if (entry.namespaceName) parts.push(`* as ${entry.namespaceName}`);
  if (entry.named.length) parts.push(`{ ${[...new Set(entry.named)].join(', ')} }`);
  if (!parts.length) return `${prefix}${literal};`;
  return `${prefix}${parts.join(', ')} from ${literal};`;
}

function acceptsImportEdit(target: ParsedImportLine, edit: ImportEdit): boolean {
  if (target.moduleSpecifier !== edit.moduleSpecifier || target.isTypeOnly !== Boolean(edit.isTypeOnly)) return false;
  if (target.defaultName && edit.defaultName && target.defaultName !== edit.defaultName) return false;
  if (target.namespaceName && edit.namespaceName && target.namespaceName !== edit.namespaceName) return false;
  const hasNamed = target.named.length || edit.named?.length;
  const hasNamespace = target.namespaceName || edit.namespaceName;
  if (hasNamed && hasNamespace) return false;
  return !(target.isTypeOnly && (target.defaultName || edit.defaultName) && (hasNamed || hasNamespace));
}

function mergeEditIntoParsed(target: ParsedImportLine, edit: ImportEdit): void {
  if (edit.defaultName && !target.defaultName) target.defaultName = edit.defaultName;
  if (edit.namespaceName && !target.namespaceName) target.namespaceName = edit.namespaceName;
  if (edit.named?.length) target.named.push(...edit.named);
}

function newImportInsertion(
  text: string,
  source: ts.SourceFile,
  existingImports: readonly ts.ImportDeclaration[],
  lines: readonly string[],
): { start: number; text: string } {
  const joined = lines.join('\n');
  if (existingImports.length) {
    const last = existingImports[existingImports.length - 1];
    return { start: last.getEnd(), text: `\n${joined}` };
  }
  let lastDirective: ts.ExpressionStatement | undefined;
  for (const stmt of source.statements) {
    if (!ts.isExpressionStatement(stmt) || !ts.isStringLiteralLike(stmt.expression)) break;
    lastDirective = stmt;
  }
  if (lastDirective) {
    return { start: lastDirective.getEnd(), text: `\n${joined}` };
  }
  const shebang = /^#![^\n]*\r?\n/.exec(text);
  if (shebang) {
    return { start: shebang[0].length, text: `${joined}\n` };
  }
  return { start: 0, text: `${joined}\n` };
}

/**
 * Merges structured `ImportEdit`s into existing import declarations in `text` (or inserts a single
 * import per module specifier after any leading shebang, directive prologues, or existing imports)
 * without creating duplicate imports.
 */
export function applyImportEdits(text: string, edits: readonly ImportEdit[], fileName = 'file.ts'): string {
  if (!edits.length) return text;
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const existingImports = source.statements.filter(ts.isImportDeclaration);
  const matchedReplacements = new Map<ts.ImportDeclaration, ParsedImportLine>();
  const parsedImports = existingImports.map((declaration) => ({
    declaration,
    parsed: parseImportStatement(declaration),
  }));
  const newImports: ParsedImportLine[] = [];

  for (const edit of edits) {
    const match = parsedImports.find(({ parsed }) => parsed && acceptsImportEdit(parsed, edit));
    if (match?.parsed) {
      mergeEditIntoParsed(match.parsed, edit);
      matchedReplacements.set(match.declaration, match.parsed);
      continue;
    }
    // Import attributes affect module loading. A plain requested import cannot safely inherit or omit them.
    if (
      existingImports.some(
        (declaration) =>
          declaration.attributes &&
          ts.isStringLiteral(declaration.moduleSpecifier) &&
          declaration.moduleSpecifier.text === edit.moduleSpecifier,
      )
    )
      throw new Error(
        `Cannot combine a generated import with import attributes for ${edit.moduleSpecifier}. No fixes applied.`,
      );
    let current = newImports.find((entry) => acceptsImportEdit(entry, edit));
    if (!current) {
      current = { moduleSpecifier: edit.moduleSpecifier, named: [], isTypeOnly: Boolean(edit.isTypeOnly) };
      newImports.push(current);
    }
    mergeEditIntoParsed(current, edit);
  }

  const textEdits = [...matchedReplacements.entries()].map(([decl, parsed]) => ({
    start: decl.getStart(source),
    end: decl.getEnd(),
    text: formatImport(parsed),
  }));
  if (newImports.length) {
    const insertion = newImportInsertion(text, source, existingImports, newImports.map(formatImport));
    textEdits.push({ start: insertion.start, end: insertion.start, text: insertion.text });
  }
  let result = text;
  for (const rep of textEdits.sort((a, b) => b.start - a.start)) {
    result = result.slice(0, rep.start) + rep.text + result.slice(rep.end);
  }
  return result;
}

function parsePureImportBlock(text: string): ImportEdit[] | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  const source = ts.createSourceFile('import-edit.ts', trimmed, ts.ScriptTarget.Latest, true);
  if (source.parseDiagnostics?.length || !source.statements.length) return undefined;
  const edits: ImportEdit[] = [];
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) return undefined;
    const parsed = parseImportStatement(statement);
    if (!parsed) return undefined;
    edits.push(parsed);
  }
  return edits;
}

function importBindingKeys(edits: readonly ImportEdit[]): Set<string> {
  const keys = new Set<string>();
  for (const edit of edits) {
    const scope = `${edit.isTypeOnly ? 'type:' : ''}${edit.moduleSpecifier}`;
    keys.add(`${scope}|module`);
    if (edit.defaultName) keys.add(`${scope}|default:${edit.defaultName}`);
    if (edit.namespaceName) keys.add(`${scope}|namespace:${edit.namespaceName}`);
    for (const name of edit.named ?? []) keys.add(`${scope}|named:${name}`);
  }
  return keys;
}

// A change that drops or narrows an import must not be merged back into the existing import, which
// would undo it; only changes that keep every binding of `before` and add more are coalesced.
function isPureImportChange(change: FixChange): boolean {
  if (change.create || change.line !== 1) return false;
  const after = parsePureImportBlock(change.after);
  if (!after) return false;
  if (change.before === '') return true;
  const before = parsePureImportBlock(change.before);
  if (!before) return false;
  const keptKeys = importBindingKeys(after);
  const originalKeys = importBindingKeys(before);
  return [...originalKeys].every((key) => keptKeys.has(key)) && keptKeys.size > originalKeys.size;
}

/**
 * Coalesces multiple line-1 pure-import `FixChange`s targeting the same file into a single
 * non-colliding `FixChange` using AST-level import merging.
 */
export function coalesceImportChanges(
  changes: readonly FixChange[],
  readText: (file: string) => string | undefined,
): FixChange[] {
  const byFile = new Map<string, FixChange[]>();
  const passthrough: FixChange[] = [];

  for (const change of changes) {
    if (isPureImportChange(change)) {
      const list = byFile.get(change.file) ?? [];
      list.push(change);
      byFile.set(change.file, list);
      continue;
    }
    passthrough.push(change);
  }

  const coalesced: FixChange[] = [...passthrough];
  for (const [file, group] of byFile) {
    const existingText = readText(file) ?? '';
    const edits = group.flatMap((change) => parsePureImportBlock(change.after) ?? []);
    if (group.length === 1) {
      const source = ts.createSourceFile(file, existingText, ts.ScriptTarget.Latest, true);
      const specifiers = new Set(edits.map((edit) => edit.moduleSpecifier));
      const hasMatchingImport = source.statements.some(
        (stmt) =>
          ts.isImportDeclaration(stmt) &&
          ts.isStringLiteral(stmt.moduleSpecifier) &&
          specifiers.has(stmt.moduleSpecifier.text),
      );
      const hasLeadingHeader =
        existingText.startsWith('#!') ||
        Boolean(
          source.statements[0] &&
          ts.isExpressionStatement(source.statements[0]) &&
          ts.isStringLiteralLike(source.statements[0].expression),
        );
      if (!hasMatchingImport && !hasLeadingHeader) {
        coalesced.push(group[0]);
        continue;
      }
    }
    const updated = applyImportEdits(existingText, edits, file);
    if (updated === existingText) continue;
    const existingLines = existingText.replaceAll('\r\n', '\n').split('\n');
    const updatedLines = updated.replaceAll('\r\n', '\n').split('\n');
    // Compute minimal prefix/suffix diff so unrelated lines above and below stay outside the hunk.
    let suffix = 0;
    while (
      suffix < existingLines.length &&
      suffix < updatedLines.length &&
      existingLines[existingLines.length - 1 - suffix] === updatedLines[updatedLines.length - 1 - suffix]
    ) {
      suffix++;
    }
    let prefix = 0;
    while (
      prefix < existingLines.length - suffix &&
      prefix < updatedLines.length - suffix &&
      existingLines[prefix] === updatedLines[prefix]
    ) {
      prefix++;
    }
    if (prefix === existingLines.length - suffix && prefix > 0) prefix--;
    else if (prefix === existingLines.length - suffix && suffix > 0) suffix--;
    const beforeSlice = existingLines.slice(prefix, existingLines.length - suffix).join('\n');
    const afterSlice = updatedLines.slice(prefix, updatedLines.length - suffix).join('\n');
    coalesced.push({ file, line: prefix + 1, before: beforeSlice, after: afterSlice });
  }
  return coalesced;
}

export { isPureImportChange };
