import fs from 'node:fs';
import { createRequire } from 'node:module';
import type * as TypeScript from 'typescript';
import type { Node, SourceFile, SyntaxKind } from 'typescript';
import type { Finding } from '../types.js';

type Compiler = typeof TypeScript;

const scriptFile = /\.[cm]?[jt]sx?$/i;
const requireModule = createRequire(import.meta.url);

function statementTerminators(kind: Compiler['SyntaxKind']): ReadonlySet<SyntaxKind> {
  return new Set([
    kind.ExpressionStatement,
    kind.VariableStatement,
    kind.ReturnStatement,
    kind.ThrowStatement,
    kind.BreakStatement,
    kind.ContinueStatement,
    kind.DebuggerStatement,
    kind.ImportDeclaration,
    kind.ImportEqualsDeclaration,
    kind.ExportDeclaration,
    kind.ExportAssignment,
    kind.TypeAliasDeclaration,
  ]);
}

function endsStatement(token: Node, terminators: ReadonlySet<SyntaxKind>): boolean {
  for (let owner = token.parent; owner?.end === token.end; owner = owner.parent) {
    if (terminators.has(owner.kind)) return true;
  }
  return false;
}

function normalizedRow(
  ts: Compiler,
  source: SourceFile,
  line: number,
  terminators: ReadonlySet<SyntaxKind>,
): string | undefined {
  const starts = source.getLineStarts();
  const from = starts[line - 1];
  if (from === undefined) return;
  const to = starts[line] ?? source.text.length;
  const tokens: Node[] = [];
  function collect(node: Node): void {
    if (node.end <= from || node.pos >= to) return;
    if (node.kind <= ts.SyntaxKind.LastToken) tokens.push(node);
    else for (const child of node.getChildren(source)) collect(child);
  }
  collect(source);

  let next = from;
  const row: string[] = [];
  let lastToken: Node | undefined;
  for (const token of tokens) {
    const start =
      ts.isJsxText(token) || token.kind === ts.SyntaxKind.JsxTextAllWhiteSpaces ? token.pos : token.getStart(source);
    if (start >= to || token.end <= start) continue;
    // A token that spans lines, or unknown text such as a comment, keeps its exact-text fingerprint.
    if (start < next || token.end > to || source.text.slice(next, start).trim()) return;
    row.push(source.text.slice(start, token.end));
    next = token.end;
    lastToken = token;
  }
  if (!lastToken || source.text.slice(next, to).trim()) return;
  const ended = endsStatement(lastToken, terminators);
  if (ended && lastToken.kind === ts.SyntaxKind.SemicolonToken) row.pop();
  // An omitted semicolon may continue an expression onto the next line instead of ending a statement.
  return '\0baseline-tokens-v1\0' + JSON.stringify([ended, row]);
}

function normalizedBaselineLines(findings: readonly Finding[]) {
  const lines = new Map<string, Set<number>>();
  for (const { file, line } of findings) {
    if (!file || !line || !scriptFile.test(file)) continue;
    const requested = lines.get(file) ?? new Set<number>();
    requested.add(line);
    lines.set(file, requested);
  }
  if (!lines.size) return () => undefined;
  const ts: Compiler = requireModule('typescript');
  const terminators = statementTerminators(ts.SyntaxKind);
  const normalized = new Map<string, Map<number, string>>();
  for (const [file, requested] of lines) {
    let text: string;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    if (source.parseDiagnostics?.length) continue;
    const entries = new Map<number, string>();
    for (const line of requested) {
      const row = normalizedRow(ts, source, line, terminators);
      if (row !== undefined) entries.set(line, row);
    }
    normalized.set(file, entries);
  }
  return (file: string, line: number | undefined): string | undefined =>
    line === undefined ? undefined : normalized.get(file)?.get(line);
}

export { normalizedBaselineLines };
