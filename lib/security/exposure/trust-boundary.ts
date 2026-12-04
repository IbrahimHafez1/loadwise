// `trust-boundary-violation`: request data written into application-wide state that every request
// and every rendered view trusts: Express `app.locals` (also through `req.app` / `res.app`) and Koa
// `app.context`. Per-user stores such as the session are left alone: storing the caller's own input
// there is routine.
import { ts } from '../../performance/engine/compiler.js';
import type { BinaryExpression, CallExpression, Expression, Node } from 'typescript';
import type { SecurityRuleContext } from '../../shared/types.js';

const ruleId = 'trust-boundary-violation';
const sharedStores = new Set(['locals', 'context']);

// `req.app.locals`, `app.locals`, `ctx.app.context`: the store a write lands in.
function isSharedStore(node: Expression) {
  const store = ts.skipOuterExpressions(node);
  if (!ts.isPropertyAccessExpression(store) || !sharedStores.has(store.name.text)) return false;
  const owner = ts.skipOuterExpressions(store.expression);
  const ownerName = ts.isIdentifier(owner) ? owner.text : ts.isPropertyAccessExpression(owner) ? owner.name.text : '';
  return ownerName === 'app';
}

function report(node: Node, value: Expression, context: SecurityRuleContext) {
  // Any anchored allowlist validates a stored value; the LDAP sink kind is the one whose closed-alphabet
  // check accepts a single character class with spaces and dots, as schema validators write them.
  const trace = context.taint.trace(value, 'ldap');
  if (!trace) return;
  context.report(
    node,
    ruleId,
    `Request data (\`${trace.label}\`) is stored in application-wide state that every later request and view trusts. Validate it against an allowlist first, or keep it in per-request or per-user state.`,
    undefined,
    { taint: trace },
  );
}

// `req.app.locals.banner = req.query.text` and `req.app.locals['banner'] = ...`.
function checkAssignment(expression: BinaryExpression, context: SecurityRuleContext) {
  if (expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return;
  const target = ts.skipOuterExpressions(expression.left);
  if (!ts.isPropertyAccessExpression(target) && !ts.isElementAccessExpression(target)) return;
  if (!isSharedStore(target.expression)) return;
  report(target, expression.right, context);
}

// `Object.assign(req.app.locals, { banner: req.query.text })`.
function checkCall(call: CallExpression, context: SecurityRuleContext) {
  const callee = ts.skipOuterExpressions(call.expression);
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'assign') return;
  if (callee.expression.getText() !== 'Object') return;
  const [target, ...sources] = call.arguments;
  if (!target || !isSharedStore(target)) return;
  for (const source of sources) {
    const value = ts.skipOuterExpressions(source);
    if (!ts.isObjectLiteralExpression(value)) {
      report(source, source, context);
      continue;
    }
    for (const property of value.properties) {
      if (ts.isPropertyAssignment(property)) report(property, property.initializer, context);
      else if (ts.isShorthandPropertyAssignment(property)) report(property, property.name, context);
      else if (ts.isSpreadAssignment(property)) report(property, property.expression, context);
    }
  }
}

export { checkAssignment, checkCall };
