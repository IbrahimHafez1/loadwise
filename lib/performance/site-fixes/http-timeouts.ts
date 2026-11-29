import { ts, calleeCall, addProperty, addOptionsArgument, replaceNode } from './helpers.js';
import { describeCall, skipParentheses } from '../request/http-timeouts.js';
import { effectiveProperty } from '../../shared/analysis/ast-semantics.js';
import type { CallExpression, ObjectLiteralExpression } from 'typescript';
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

function hasProperty(literal: ObjectLiteralExpression, names: readonly string[]): boolean {
  return literal.properties.some(
    (property) =>
      property.name &&
      (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) &&
      names.includes(property.name.text),
  );
}

// Uploads, inference, exports and other writes can legitimately take longer than the placeholder
// limit.
function mayRunLong(call: CallExpression, target: HttpCallDescription, literal?: ObjectLiteralExpression): boolean {
  if (literal && hasProperty(literal, ['body', 'data'])) return true;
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
  const value = limitSource[target.limitProperty];
  const property = `${target.limitProperty}: ${value}`;
  const options = call.arguments[target.optionsIndex];
  if (options) {
    const literal = skipParentheses(options);
    if (!ts.isObjectLiteralExpression(literal)) return;
    const existing = effectiveProperty(literal, target.limitProperty);
    if (existing === undefined) return withReview(addProperty(literal, property, text), call, target, literal);
    if (existing === 'unknown' || !ts.isPropertyAssignment(existing)) return;
    // A void expression may still run code to compute the ineffective value.
    if (ts.isVoidExpression(skipParentheses(existing.initializer))) return;
    return withReview(replaceNode(existing.initializer, value), call, target, literal);
  }
  if (call.arguments.length !== target.optionsIndex) return;
  return withReview(addOptionsArgument(call, property, text), call, target);
}

export default { 'http-call-without-timeout': timeoutFix };
