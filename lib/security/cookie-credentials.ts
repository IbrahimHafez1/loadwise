import { ts } from '../performance/engine/compiler.js';
import { isUnshadowedGlobal, unwrapExpression } from '../shared/analysis/ast-semantics.js';
import type { CheckerAdapter } from '../shared/types.js';
import type { CallExpression, Expression, Node, ParameterDeclaration } from 'typescript';

function inlineHandler(expression: Expression) {
  const value = unwrapExpression(expression);
  return ts.isArrowFunction(value) || ts.isFunctionExpression(value) ? value : undefined;
}

// Inline handlers and transparent local wrappers whose returned middleware directly forwards its
// request to the callback, including Promise.resolve(callback(req, res, next)).catch(next).
function forwardedHandler(argument: Expression, checker: CheckerAdapter) {
  const direct = inlineHandler(argument);
  if (direct) return direct;
  if (!ts.isCallExpression(argument) || argument.arguments.length !== 1) return;
  const callback = inlineHandler(argument.arguments[0]);
  const factory = checker.getResolvedSignature(argument)?.declaration;
  if (!callback || !factory || !ts.isArrowFunction(factory) || !ts.isArrowFunction(factory.body)) return;
  const middleware = factory.body;
  const request = middleware.parameters[0];
  if (!request || ts.isBlock(middleware.body)) return;
  let value = unwrapExpression(middleware.body);
  if (
    ts.isCallExpression(value) &&
    ts.isPropertyAccessExpression(value.expression) &&
    value.expression.name.text === 'catch'
  ) {
    value = unwrapExpression(value.expression.expression);
  }
  if (
    ts.isCallExpression(value) &&
    ts.isPropertyAccessExpression(value.expression) &&
    value.expression.name.text === 'resolve' &&
    isUnshadowedGlobal(value.expression.expression, 'Promise', checker) &&
    value.arguments.length === 1
  ) {
    value = unwrapExpression(value.arguments[0]);
  }
  if (!ts.isCallExpression(value) || !ts.isIdentifier(value.expression) || !value.arguments.length) return;
  if (
    checker.getSymbolAtLocation(value.expression)?.valueDeclaration !== factory.parameters[0] ||
    checker.getSymbolAtLocation(value.arguments[0])?.valueDeclaration !== request
  )
    return;
  return callback;
}

function requestCookie(value: Expression, request: ParameterDeclaration, checker: CheckerAdapter) {
  const access = unwrapExpression(value);
  if (!(ts.isElementAccessExpression(access) || ts.isPropertyAccessExpression(access))) return false;
  const store = unwrapExpression(access.expression);
  return (
    ts.isPropertyAccessExpression(store) &&
    ['cookies', 'signedCookies'].includes(store.name.text) &&
    ts.isIdentifier(store.expression) &&
    checker.getSymbolAtLocation(store.expression)?.valueDeclaration === request
  );
}

// Follow a directly returned request cookie through one local helper and an optional immutable
// token binding. A helper that only reads a cookie while returning a body credential is unrelated.
function credentialSource(expression: Expression, request: ParameterDeclaration, checker: CheckerAdapter) {
  let value = unwrapExpression(expression);
  if (ts.isIdentifier(value)) {
    const initial = checker.getSymbolAtLocation(value)?.valueDeclaration;
    if (
      !initial ||
      !ts.isVariableDeclaration(initial) ||
      !(initial.parent.flags & ts.NodeFlags.Const) ||
      !initial.initializer
    )
      return false;
    value = unwrapExpression(initial.initializer);
  }
  if (requestCookie(value, request, checker)) return true;
  if (
    !ts.isCallExpression(value) ||
    !value.arguments[0] ||
    checker.getSymbolAtLocation(value.arguments[0])?.valueDeclaration !== request
  )
    return false;
  const helper = checker.getResolvedSignature(value)?.declaration;
  if (!helper || !ts.isFunctionDeclaration(helper) || !helper.body || !helper.parameters[0]) return false;
  const parameter = helper.parameters[0];
  function returnsCookie(node: Node): boolean | undefined {
    if (ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node))
      return node.expression && requestCookie(node.expression, parameter, checker) ? true : undefined;
    return ts.forEachChild(node, returnsCookie);
  }
  return !!returnsCookie(helper.body);
}

export function consumesCookieCredential(argument: Expression, checker: CheckerAdapter) {
  const handler = forwardedHandler(argument, checker);
  const request = handler?.parameters[0];
  if (!handler || !request) return false;
  function consumes(call: CallExpression, request: ParameterDeclaration) {
    const callee = call.expression;
    if (
      !ts.isPropertyAccessExpression(callee) ||
      !['logout', 'refresh', 'authenticate'].includes(callee.name.text) ||
      !ts.isIdentifier(callee.expression) ||
      !call.arguments[0] ||
      !credentialSource(call.arguments[0], request, checker)
    )
      return false;
    const receiver = checker.getSymbolAtLocation(callee.expression)?.valueDeclaration;
    if (!receiver || !ts.isVariableDeclaration(receiver) || !(receiver.parent.flags & ts.NodeFlags.Const)) return false;
    const service = receiver.initializer;
    return (
      !!service &&
      ts.isNewExpression(service) &&
      ts.isIdentifier(service.expression) &&
      /^(?:Auth|Authentication|Session)Service$/.test(service.expression.text)
    );
  }
  function visit(node: Node): boolean | undefined {
    if (ts.isFunctionLike(node)) return;
    if (ts.isCallExpression(node) && request && consumes(node, request)) return true;
    return ts.forEachChild(node, visit);
  }
  return !!visit(handler.body);
}
