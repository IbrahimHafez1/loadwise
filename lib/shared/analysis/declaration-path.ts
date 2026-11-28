// The names of the declarations that enclose a line, outermost first: functions, methods, accessors,
// classes, variables and properties. Finding ids use them to tell identical lines apart, so the
// bundled compiler parses the file and the names do not depend on --native.
import fs from 'node:fs';
import * as bundled from 'typescript';

type DeclarationPathReader = (absoluteFile: string, line: number | undefined) => string[];

const scriptFile = /\.[cm]?[jt]sx?$/i;

function declarationName(node: bundled.Node, sourceFile: bundled.SourceFile): string | undefined {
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

function namesAt(sourceFile: bundled.SourceFile, line: number): string[] {
  const lineStarts = sourceFile.getLineStarts();
  if (!Number.isInteger(line) || line < 1 || line > lineStarts.length) return [];
  let position = lineStarts[line - 1];
  while (sourceFile.text[position] === ' ' || sourceFile.text[position] === '\t') position++;
  const names: string[] = [];
  let node: bundled.Node | undefined = sourceFile;
  while (node) {
    node = bundled.forEachChild(node, (child: bundled.Node) =>
      child.getStart(sourceFile) <= position && position < child.end ? child : undefined,
    );
    const name = node && declarationName(node, sourceFile);
    if (name) names.push(name);
  }
  return names;
}

function createDeclarationPathReader(): DeclarationPathReader {
  const sources = new Map<string, bundled.SourceFile | undefined>();
  return function declarationPath(absoluteFile, line) {
    if (!scriptFile.test(absoluteFile) || line === undefined) return [];
    if (!sources.has(absoluteFile)) {
      let sourceFile: bundled.SourceFile | undefined;
      try {
        const text = fs.readFileSync(absoluteFile, 'utf8');
        sourceFile = bundled.createSourceFile(absoluteFile, text, bundled.ScriptTarget.Latest, false);
      } catch {
        // An unreadable file has no names; its identical lines keep their ordinal suffixes.
      }
      sources.set(absoluteFile, sourceFile);
    }
    const sourceFile = sources.get(absoluteFile);
    return sourceFile ? namesAt(sourceFile, line) : [];
  };
}

export { createDeclarationPathReader };
export type { DeclarationPathReader };
