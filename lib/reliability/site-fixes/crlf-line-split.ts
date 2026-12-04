import { staticMemberName } from '../../shared/analysis/ast-semantics.js';
import { ancestor, replaceNode, ts } from '../../performance/site-fixes/helpers.js';
import type { CallExpression, Node, SourceFile } from 'typescript';
import type { SiteFixBuilder, SiteFixInput } from '../../shared/types.js';

function splitAtFinding(node: Node, sourceFile: SourceFile): CallExpression | undefined {
  const start = node.getStart(sourceFile);
  let split: CallExpression | undefined;
  for (let call = ancestor(node, ts.isCallExpression); call; call = ancestor(call.parent, ts.isCallExpression)) {
    const callStart = call.getStart(sourceFile);
    if (callStart < start) break;
    if (callStart !== start || staticMemberName(call.expression) !== 'split') continue;
    if (split) return;
    split = call;
  }
  return split;
}

// The variable holding the split lines and every later variable initialized from one of those names.
function splitResultNames(split: CallExpression, sourceFile: SourceFile): Set<string> {
  const names = new Set<string>();
  const declaration = split.parent;
  if (!ts.isVariableDeclaration(declaration) || !ts.isIdentifier(declaration.name)) return names;
  names.add(declaration.name.text);
  const visit = (node: Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isIdentifier(node.initializer) &&
      names.has(node.initializer.text)
    )
      names.add(node.name.text);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return names;
}

function mentions(node: Node, split: CallExpression, names: ReadonlySet<string>): boolean {
  if (node === split || (ts.isIdentifier(node) && names.has(node.text))) return true;
  return Boolean(ts.forEachChild(node, (child) => mentions(child, split, names) || undefined));
}

// Lines split on '\n' keep their '\r' and a later join restores CRLF endings. After the edit that
// join would write LF endings instead, so the edit is not offered.
function joinsSplitLines(split: CallExpression, sourceFile: SourceFile): boolean {
  const names = splitResultNames(split, sourceFile);
  const visit = (node: Node): boolean => {
    if (
      ts.isCallExpression(node) &&
      (ts.isPropertyAccessExpression(node.expression) || ts.isElementAccessExpression(node.expression)) &&
      staticMemberName(node.expression) === 'join' &&
      mentions(node.expression.expression, split, names)
    )
      return true;
    return Boolean(ts.forEachChild(node, (child) => visit(child) || undefined));
  };
  return visit(sourceFile);
}

function crlfSplitFix({ node, sourceFile }: SiteFixInput) {
  if (!node || !sourceFile) return;
  const split = splitAtFinding(node, sourceFile);
  const delimiter = split?.arguments[0];
  if (!split || !delimiter || !ts.isStringLiteralLike(delimiter) || delimiter.text !== '\n') return;
  if (joinsSplitLines(split, sourceFile)) return;
  return {
    edits: [replaceNode(delimiter, '/\\r?\\n/')],
    note: 'The delimiter handles LF and CRLF line endings. Review the other consumers of the split lines.',
    requiresReview: true,
  };
}

export default { 'crlf-unsafe-line-split': crlfSplitFix } satisfies Record<string, SiteFixBuilder>;
