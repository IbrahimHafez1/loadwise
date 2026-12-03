import fs from 'node:fs';
import { createRequire } from 'node:module';
import type * as TypeScript from 'typescript';
import type { Node, SourceFile, SyntaxKind } from 'typescript';
import type { Finding } from '../types.js';

type Compiler = typeof TypeScript;

interface BaselineRow {
  line: number;
  from: number;
  to: number;
  tokens: Node[];
}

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

function indexRequestedRows(ts: Compiler, source: SourceFile, requested: ReadonlySet<number>): BaselineRow[] {
  const starts = source.getLineStarts();
  const rows: BaselineRow[] = [];
  for (const line of [...requested].sort((left, right) => left - right)) {
    const from = starts[line - 1];
    const to = starts[line] ?? source.text.length;
    if (from !== undefined && from < to) rows.push({ line, from, to, tokens: [] });
  }

  function firstRowAtOrAfter(offset: number, edge: 'from' | 'to', first: number, last: number): number {
    while (first < last) {
      const middle = first + Math.floor((last - first) / 2);
      if (rows[middle][edge] < offset) first = middle + 1;
      else last = middle;
    }
    return first;
  }

  function collect(node: Node, first: number, last: number): void {
    if (first === last || node.end <= rows[first].from || node.pos >= rows[last - 1].to) return;
    // Limit each subtree to overlapping requested rows while preserving the parser's token order.
    if (rows[first].to <= node.pos) first = firstRowAtOrAfter(node.pos + 1, 'to', first + 1, last);
    if (rows[last - 1].from >= node.end) last = firstRowAtOrAfter(node.end, 'from', first, last - 1);
    if (first === last) return;
    if (node.kind <= ts.SyntaxKind.LastToken) {
      for (let index = first; index < last; index++) rows[index].tokens.push(node);
    } else {
      for (const child of node.getChildren(source)) collect(child, first, last);
    }
  }
  collect(source, 0, rows.length);
  return rows;
}

function normalizedRow(
  ts: Compiler,
  source: SourceFile,
  { from, to, tokens }: BaselineRow,
  terminators: ReadonlySet<SyntaxKind>,
): string | undefined {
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

function normalizedBaselineLines(findings: readonly Pick<Finding, 'file' | 'line'>[]) {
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
    for (const row of indexRequestedRows(ts, source, requested)) {
      const fingerprint = normalizedRow(ts, source, row, terminators);
      if (fingerprint !== undefined) entries.set(row.line, fingerprint);
    }
    normalized.set(file, entries);
  }
  return (file: string, line: number | undefined): string | undefined =>
    line === undefined ? undefined : normalized.get(file)?.get(line);
}

export { normalizedBaselineLines };
