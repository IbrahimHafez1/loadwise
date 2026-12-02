// reflected-xss-response: request data interpolated into an HTML string that is sent back
// unescaped.
import { ts } from '../../performance/engine/compiler.js';
import { constInitializer } from '../../shared/analysis/ast-semantics.js';
import { unwrap, chainRootName, methodName } from './literals.js';
import { reportTraced } from './report.js';
import type { BinaryExpression, CallExpression, Expression } from 'typescript';
import type { CheckerAdapter, SecurityRuleContext } from '../../shared/types.js';

const ruleId = 'reflected-xss-response';
const message = '`<source>` is placed into an HTML response without escaping. Escape it or return JSON.';
const contextualReason = 'Contextual in v1; confirm the response is served as HTML.';
const responseNames = new Set(['res', 'response', 'reply']);
const jsonContentTypePattern = /application\/json|\.type\(\s*['"]json['"]\s*\)/;

interface StringParts {
  values: Expression[];
  hasMarkup: boolean;
}

function constStringInitializer(expression: Expression, checker: CheckerAdapter): Expression | undefined {
  const seen = new Set<Expression>();
  let current = unwrap(expression);
  while (ts.isIdentifier(current) && !seen.has(current)) {
    seen.add(current);
    const next = constInitializer(current, checker);
    if (!next) return;
    current = unwrap(next);
  }
  return ts.isStringLiteralLike(current) ||
    ts.isTemplateExpression(current) ||
    (ts.isBinaryExpression(current) && current.operatorToken.kind === ts.SyntaxKind.PlusToken)
    ? current
    : undefined;
}

// The parts of a string built by a template or `+`, and whether any literal part opens a tag.
function stringParts(
  expression: Expression,
  checker: CheckerAdapter,
  parts: StringParts = { values: [], hasMarkup: false },
  seen = new Set<Expression>(),
): StringParts {
  const node = unwrap(expression);
  if (seen.has(node)) {
    parts.values.push(node);
    return parts;
  }
  seen.add(node);
  if (ts.isTemplateExpression(node)) {
    parts.hasMarkup ||=
      node.head.text.includes('<') || node.templateSpans.some((span) => span.literal.text.includes('<'));
    node.templateSpans.forEach((span) => stringParts(span.expression, checker, parts, seen));
  } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    stringParts(node.left, checker, parts, seen);
    stringParts(node.right, checker, parts, seen);
  } else if (ts.isStringLiteralLike(node)) parts.hasMarkup ||= node.text.includes('<');
  else if (ts.isIdentifier(node)) {
    const resolved = constStringInitializer(node, checker);
    if (resolved) stringParts(resolved, checker, parts, seen);
    else parts.values.push(node);
  } else parts.values.push(node);
  return parts;
}

function checkBody(body: Expression, context: SecurityRuleContext) {
  const scope = ts.findAncestor(body, ts.isFunctionLike);
  if (scope && jsonContentTypePattern.test(scope.getText())) return;
  const parts = stringParts(body, context.checker);
  if (!parts.hasMarkup) return;
  for (const value of parts.values) {
    const traced = context.taint.trace(value, 'html');
    if (traced)
      return reportTraced(context, value, ruleId, message.replace('<source>', traced.label), traced, contextualReason);
  }
}

function checkCall(call: CallExpression, context: SecurityRuleContext) {
  const rootName = chainRootName(call.expression);
  if (methodName(call) !== 'send' || !rootName || !responseNames.has(rootName)) return;
  if (call.arguments[0]) checkBody(call.arguments[0], context);
}

// `ctx.body = '<p>' + ctx.query.name`
function checkAssignment(node: BinaryExpression, context: SecurityRuleContext) {
  if (node.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return;
  const target = unwrap(node.left);
  if (ts.isPropertyAccessExpression(target) && target.name.text === 'body' && chainRootName(target) === 'ctx')
    checkBody(node.right, context);
}

export { checkCall, checkAssignment };
