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

function crlfSplitFix({ node, sourceFile }: SiteFixInput) {
  if (!node || !sourceFile) return;
  const delimiter = splitAtFinding(node, sourceFile)?.arguments[0];
  if (!delimiter || !ts.isStringLiteralLike(delimiter) || delimiter.text !== '\n') return;
  return {
    edits: [replaceNode(delimiter, '/\\r?\\n/')],
    note: 'The delimiter handles LF and CRLF line endings. Review the other consumers of the split lines.',
    requiresReview: true,
  };
}

export default { 'crlf-unsafe-line-split': crlfSplitFix } satisfies Record<string, SiteFixBuilder>;
