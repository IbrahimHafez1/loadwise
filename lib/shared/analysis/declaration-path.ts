// The names of the declarations that enclose a line, outermost first: functions, methods, accessors,
// classes, variables and properties. Finding ids use them to tell identical lines apart, so the
// bundled compiler parses the file and the names do not depend on --native.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import type * as TypeScript from 'typescript';
import type { Node, SourceFile } from 'typescript';

type DeclarationPathReader = (absoluteFile: string, line: number | undefined) => string[];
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

function namesAt(bundled: Compiler, sourceFile: SourceFile, line: number): string[] {
  const lineStarts = sourceFile.getLineStarts();
  if (!Number.isInteger(line) || line < 1 || line > lineStarts.length) return [];
  let position = lineStarts[line - 1];
  while (sourceFile.text[position] === ' ' || sourceFile.text[position] === '\t') position++;
  const names: string[] = [];
  let node: Node | undefined = sourceFile;
  while (node) {
    node = bundled.forEachChild(node, (child: Node) =>
      child.getStart(sourceFile) <= position && position < child.end ? child : undefined,
    );
    const name = node && declarationName(bundled, node, sourceFile);
    if (name) names.push(name);
  }
  return names;
}

function createDeclarationPathReader(): DeclarationPathReader {
  const sources = new Map<string, SourceFile | undefined>();
  let bundled: Compiler | undefined;
  return function declarationPath(absoluteFile, line) {
    if (!scriptFile.test(absoluteFile) || line === undefined) return [];
    if (!sources.has(absoluteFile)) {
      let sourceFile: SourceFile | undefined;
      try {
        const text = fs.readFileSync(absoluteFile, 'utf8');
        const compiler: Compiler = (bundled ??= requireModule('typescript'));
        sourceFile = compiler.createSourceFile(absoluteFile, text, compiler.ScriptTarget.Latest, false);
      } catch {
        // An unreadable file has no names; its identical lines keep their ordinal suffixes.
      }
      sources.set(absoluteFile, sourceFile);
    }
    const sourceFile = sources.get(absoluteFile);
    return sourceFile && bundled ? namesAt(bundled, sourceFile, line) : [];
  };
}

export { createDeclarationPathReader };
