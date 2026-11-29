// The names of the declarations that enclose a line, outermost first: functions, methods, accessors,
// classes, variables and properties. Finding ids use them to tell identical lines apart, so the
// bundled compiler parses the file and the names do not depend on --native.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import type * as TypeScript from 'typescript';
import type { Node, SourceFile } from 'typescript';

type DeclarationPathReader = (absoluteFile: string, line: number | undefined) => readonly string[];
type Compiler = typeof TypeScript;

const scriptFile = /\.[cm]?[jt]sx?$/i;
const requireModule = createRequire(import.meta.url);

function declarationName(bundled: Compiler, node: Node, sourceFile: SourceFile): string | undefined {
  if (
    bundled.isFunctionDeclaration(node) ||
    bundled.isFunctionExpression(node) ||
    bundled.isClassDeclaration(node) ||
    bundled.isClassExpression(node)
  )
    return node.name?.text;
  if (bundled.isConstructorDeclaration(node)) return 'constructor';
  if (
    bundled.isMethodDeclaration(node) ||
    bundled.isGetAccessorDeclaration(node) ||
    bundled.isSetAccessorDeclaration(node) ||
    bundled.isPropertyDeclaration(node) ||
    bundled.isPropertyAssignment(node) ||
    bundled.isVariableDeclaration(node)
  )
    return node.name.getText(sourceFile);
  return undefined;
}

function indexDeclarationPaths(
  bundled: Compiler,
  sourceFile: SourceFile,
  lines: ReadonlySet<number>,
): Map<number, readonly string[]> {
  const lineStarts = sourceFile.getLineStarts();
  const requests = [...lines]
    .filter((line) => Number.isInteger(line) && line >= 1 && line <= lineStarts.length)
    .sort((left, right) => left - right)
    .map((line) => {
      let position = lineStarts[line - 1];
      while (sourceFile.text[position] === ' ' || sourceFile.text[position] === '\t') position++;
      return { line, position };
    });
  const paths = new Map<number, readonly string[]>();
  let next = 0;

  function recordBefore(end: number, names: readonly string[]): void {
    while (next < requests.length && requests[next].position < end) {
      paths.set(requests[next].line, names);
      next++;
    }
  }

  // The compiler visits children in source order. Consume each requested position in the
  // first child that contains it, keeping the parent path for positions between children.
  function visit(node: Node, names: readonly string[]): void {
    bundled.forEachChild(node, (child: Node) => {
      if (next === requests.length || requests[next].position >= node.end) return true;
      if (requests[next].position >= child.end) return;
      const start = child.getStart(sourceFile);
      if (start >= child.end) return;
      recordBefore(start, names);
      if (next === requests.length || requests[next].position >= child.end) return;
      const name = declarationName(bundled, child, sourceFile);
      visit(child, name ? [...names, name] : names);
    });
    recordBefore(node.end, names);
  }

  visit(sourceFile, []);
  return paths;
}

function createDeclarationPathReader(requestedLines: ReadonlyMap<string, ReadonlySet<number>>): DeclarationPathReader {
  const paths = new Map<string, Map<number, readonly string[]>>();
  let bundled: Compiler | undefined;
  for (const [absoluteFile, lines] of requestedLines) {
    if (!scriptFile.test(absoluteFile)) continue;
    let sourceFile: SourceFile;
    let compiler: Compiler;
    try {
      const text = fs.readFileSync(absoluteFile, 'utf8');
      compiler = bundled ??= requireModule('typescript');
      sourceFile = compiler.createSourceFile(absoluteFile, text, compiler.ScriptTarget.Latest, false);
    } catch {
      // An unreadable file has no names; its identical lines keep their ordinal suffixes.
      continue;
    }
    paths.set(absoluteFile, indexDeclarationPaths(compiler, sourceFile, lines));
  }
  return (absoluteFile, line) => (line === undefined ? undefined : paths.get(absoluteFile)?.get(line)) ?? [];
}

export { createDeclarationPathReader };
