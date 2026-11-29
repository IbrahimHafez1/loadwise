import { ts, calleeCall, addProperty, addOptionsArgument, replaceNode } from './helpers.js';
import { describeCall, skipParentheses } from '../request/http-timeouts.js';
import { effectiveProperty } from '../../shared/analysis/ast-semantics.js';
import type { CallExpression, Node, ObjectLiteralExpression, SourceFile } from 'typescript';
import type { FixResult, SiteFixInput, TextEdit } from '../../shared/types.js';
import type { HttpCallDescription } from '../types/http-call.js';

const limitSource: Record<string, string> = {
  signal: 'AbortSignal.timeout(10_000)',
  timeout: '10_000',
};
const placeholderNote = 'The 10 s limit is a placeholder; tune it to the slowest response this API should ever take.';
const slowWorkNote =
  'This request sends a body or targets a long-running endpoint (upload, inference, export), so a 10 s limit can abort work that normally succeeds. ' +
  'Set the limit from the slowest response this endpoint should ever take.';
const longRunningUrl = /upload|predict|infer|export|import|download|backup|transcod|render|stream/i;
const bodyArgumentIndex = 1;

// Also true when a spread or computed key may supply one of the names.
function mayHaveProperty(literal: ObjectLiteralExpression, names: readonly string[]): boolean {
  return names.some((name) => effectiveProperty(literal, name) !== undefined);
}

// Adding or changing a property under `satisfies` can fail the type check.
function isUnderSatisfies(node: Node, call: CallExpression): boolean {
  return !!ts.findAncestor(node, (ancestor) => (ancestor === call ? 'quit' : ts.isSatisfiesExpression(ancestor)));
}

// A local binding, parameter or import of this name would replace the global the edit relies on.
function declaresName(sourceFile: SourceFile, name: string): boolean {
  return (function visit(node: Node): boolean {
    const declares =
      (ts.isVariableDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isBindingElement(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isClassDeclaration(node) ||
        ts.isClassExpression(node) ||
        ts.isEnumDeclaration(node) ||
        ts.isModuleDeclaration(node) ||
        ts.isImportClause(node) ||
        ts.isImportSpecifier(node) ||
        ts.isNamespaceImport(node) ||
        ts.isImportEqualsDeclaration(node)) &&
      !!node.name &&
      ts.isIdentifier(node.name) &&
      node.name.text === name;
    return declares || (ts.forEachChild(node, visit) ?? false);
  })(sourceFile);
}

// Uploads, inference, exports and other writes can legitimately take longer than the placeholder
// limit.
function mayRunLong(call: CallExpression, target: HttpCallDescription, literal?: ObjectLiteralExpression): boolean {
  if (literal && mayHaveProperty(literal, ['body', 'data'])) return true;
  if (
    target.library === 'axios' &&
    target.optionsIndex > bodyArgumentIndex &&
    call.arguments.length > bodyArgumentIndex
  ) {
    return true;
  }
  const [url] = call.arguments;
  return !!url && longRunningUrl.test(url.getText());
}

function withReview(
  edit: TextEdit,
  call: CallExpression,
  target: HttpCallDescription,
  literal?: ObjectLiteralExpression,
): FixResult {
  if (!mayRunLong(call, target, literal)) return { edits: [edit], note: placeholderNote };
  return { edits: [edit], note: slowWorkNote, requiresReview: true };
}

function timeoutFix({ node, text }: SiteFixInput): FixResult | undefined {
  if (!node || text === undefined) return;
  const call = calleeCall(node);
  if (!call) return;
  // The checker has already verified the receiver for this finding.
  const target = describeCall(call, () => true);
  if (!target) return;
  if (target.limitProperty === 'signal' && declaresName(call.getSourceFile(), 'AbortSignal')) return;
  const value = limitSource[target.limitProperty];
  const property = `${target.limitProperty}: ${value}`;
  const options = call.arguments[target.optionsIndex];
  if (options) {
    const literal = skipParentheses(options);
    if (!ts.isObjectLiteralExpression(literal)) return;
    const existing = effectiveProperty(literal, target.limitProperty);
    if (existing === 'unknown' || isUnderSatisfies(existing ?? literal, call)) return;
    if (existing === undefined) return withReview(addProperty(literal, property, text), call, target, literal);
    if (!ts.isPropertyAssignment(existing)) return;
    // A void expression may still run code to compute the ineffective value.
    if (ts.isVoidExpression(skipParentheses(existing.initializer))) return;
    return withReview(replaceNode(existing.initializer, value), call, target, literal);
  }
  if (call.arguments.length !== target.optionsIndex) return;
  return withReview(addOptionsArgument(call, property, text), call, target);
}

export default { 'http-call-without-timeout': timeoutFix };
