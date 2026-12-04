// `trust-boundary-violation`: request data written into application-wide state that every request
// and every rendered view trusts: Express `app.locals` (also through `req.app` / `res.app`) and Koa
// `app.context`. Per-user stores such as the session are left alone: storing the caller's own input
// there is routine.
import { ts } from '../../performance/engine/compiler.js';
import { declaredTypeImport, declaringModule, importedFrom } from '../bindings.js';
import type {
  BinaryExpression,
  CallExpression,
  Expression,
  Identifier,
  Node,
  PropertyAccessExpression,
} from 'typescript';
import type { SecurityRuleContext } from '../../shared/types.js';

const ruleId = 'trust-boundary-violation';
const sharedStores = new Set(['locals', 'context']);
const appModules = new Set(['express', 'koa']);
// `@types/express` and `@types/koa` normalize to these names.
const appTypeModules = new Set(['express', 'express-serve-static-core', 'koa']);

function declarationOf(identifier: Identifier, context: SecurityRuleContext) {
  return context.checker.getSymbolAtLocation(identifier)?.declarations?.[0];
}

// `express()`, `new Koa()` or `new (require('koa'))()`.
function isAppFactory(initializer: Expression | undefined, context: SecurityRuleContext) {
  const created = initializer && ts.skipOuterExpressions(initializer);
  if (!created || (!ts.isCallExpression(created) && !ts.isNewExpression(created))) return false;
  return appModules.has(importedFrom(ts.skipOuterExpressions(created.expression), context.checker)?.module ?? '');
}

// The annotated type is declared by Express or Koa. When the checker cannot resolve it (package not
// installed), the annotation's name must be imported from one of them; a local or unrelated type named
// `Application` is not an app.
function hasAppType(app: Identifier, context: SecurityRuleContext) {
  const type = context.checker.getTypeAtLocation(app);
  const typeDeclaration = (type.getSymbol() ?? type.aliasSymbol)?.declarations?.[0];
  const module = typeDeclaration
    ? declaringModule(typeDeclaration, context.checker)
    : declaredTypeImport(app, context.checker)?.module;
  return appTypeModules.has(module ?? '');
}

// An `app` binding created by Express or Koa, or declared with an Express or Koa application type.
// A fresh `{ locals: {} }` object named `app` lives only as long as the request.
function isAppBinding(app: Identifier, context: SecurityRuleContext) {
  const declaration = declarationOf(app, context);
  if (!declaration || (!ts.isVariableDeclaration(declaration) && !ts.isParameter(declaration))) return false;
  if (declaration.type) return hasAppType(app, context);
  return ts.isVariableDeclaration(declaration) && isAppFactory(declaration.initializer, context);
}

// `req.app`, `res.app` or `ctx.app` on a handler parameter; `req.body.app` is request data.
function isRequestApp(owner: PropertyAccessExpression, context: SecurityRuleContext) {
  const holder = ts.skipOuterExpressions(owner.expression);
  if (owner.name.text !== 'app' || !ts.isIdentifier(holder)) return false;
  const declaration = declarationOf(holder, context);
  return !!declaration && ts.isParameter(declaration);
}

// `req.app.locals`, `app.locals`, `ctx.app.context`: the store a write lands in.
function isSharedStore(node: Expression, context: SecurityRuleContext) {
  const store = ts.skipOuterExpressions(node);
  if (!ts.isPropertyAccessExpression(store) || !sharedStores.has(store.name.text)) return false;
  const owner = ts.skipOuterExpressions(store.expression);
  if (ts.isIdentifier(owner)) return owner.text === 'app' && isAppBinding(owner, context);
  return ts.isPropertyAccessExpression(owner) && isRequestApp(owner, context);
}

function report(node: Node, value: Expression, context: SecurityRuleContext) {
  // Any anchored allowlist validates a stored value, including a single character class with spaces
  // and dots as schema validators write them; escaping for another sink's syntax does not.
  const trace = context.taint.trace(value, 'trust-boundary');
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
  if (!isSharedStore(target.expression, context)) return;
  report(target, expression.right, context);
}

// `Object.assign(req.app.locals, { banner: req.query.text })`.
function checkCall(call: CallExpression, context: SecurityRuleContext) {
  const callee = ts.skipOuterExpressions(call.expression);
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'assign') return;
  if (callee.expression.getText() !== 'Object') return;
  const [target, ...sources] = call.arguments;
  if (!target || !isSharedStore(target, context)) return;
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
