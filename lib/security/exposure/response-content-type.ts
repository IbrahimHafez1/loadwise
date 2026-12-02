import { ts } from '../../performance/engine/compiler.js';
import { declaredTypeImport } from '../bindings.js';
import { isExpressRegistration } from '../express-registration.js';
import { isReassigned } from '../taint/guards.js';
import type { CallExpression, Expression, Identifier, ParameterDeclaration } from 'typescript';
import type { CheckerAdapter, SecurityRuleContext, SymbolAdapter } from '../../shared/types.js';

type MediaType = 'html' | 'non-html' | 'unknown';
const chainMethods = new Set(['status', 'type', 'contentType', 'header', 'set', 'setHeader']);
const routeMethods = new Set(['get', 'post', 'put', 'patch', 'delete', 'del', 'all', 'use', 'head', 'options']);
const responseWrites = new WeakMap<CheckerAdapter, WeakMap<SymbolAdapter, boolean>>();

function mediaType(value: Expression | undefined, shorthand: boolean): MediaType {
  if (!value || !ts.isStringLiteralLike(value)) return 'unknown';
  const literal = value.text.toLowerCase();
  const mime = literal.split(';', 1)[0].trim();
  if (mime === 'text/html' || (shorthand && literal === 'html')) return 'html';
  if (mime === 'text/plain' || mime === 'application/json' || (shorthand && ['txt', 'text', 'json'].includes(literal)))
    return 'non-html';
  return 'unknown';
}

function responseChain(expression: Expression) {
  let receiver = ts.skipOuterExpressions(expression);
  let type: MediaType | undefined;
  while (ts.isCallExpression(receiver) && ts.isPropertyAccessExpression(receiver.expression)) {
    const method = receiver.expression.name.text;
    if (!chainMethods.has(method) || ts.isOptionalChain(receiver)) break;
    const [first, second] = receiver.arguments;
    if (receiver.arguments.some((argument) => !ts.isStringLiteralLike(argument) && !ts.isNumericLiteral(argument)))
      type ??= 'unknown';
    else if (method === 'type' || method === 'contentType') type ??= mediaType(first, true);
    else if (method !== 'status') {
      if (!first || !ts.isStringLiteralLike(first)) type ??= 'unknown';
      else if (first.text.toLowerCase() === 'content-type') type ??= mediaType(second, false);
    }
    receiver = ts.skipOuterExpressions(receiver.expression.expression);
  }
  return { receiver, type };
}

function expressParameter(receiver: Identifier, context: SecurityRuleContext): ParameterDeclaration | undefined {
  const symbol = context.checker.getSymbolAtLocation(receiver);
  const parameter = symbol?.valueDeclaration;
  if (!parameter || !ts.isParameter(parameter) || !symbol) return;
  const handler = parameter.parent;
  if (!ts.isFunctionLike(handler) || handler.parameters[1] !== parameter) return;
  const declared = declaredTypeImport(receiver, context.checker);
  const registration = handler.parent;
  const typed =
    parameter.type &&
    ts.isTypeReferenceNode(parameter.type) &&
    declared?.module === 'express' &&
    declared.exported === 'Response';
  if (
    !typed &&
    !(
      ts.isCallExpression(registration) &&
      registration.arguments.some((argument) => argument === handler) &&
      ts.isPropertyAccessExpression(registration.expression) &&
      routeMethods.has(registration.expression.name.text) &&
      isExpressRegistration(registration, context)
    )
  )
    return;
  let bySymbol = responseWrites.get(context.checker);
  if (!bySymbol) {
    bySymbol = new WeakMap();
    responseWrites.set(context.checker, bySymbol);
  }
  let written = bySymbol.get(symbol);
  if (written === undefined) {
    written = isReassigned(handler, symbol, context.checker, true);
    bySymbol.set(symbol, written);
  }
  return written ? undefined : parameter;
}

// Only inherit an unconditional header immediately before the sink. An intervening
// call or branch can replace the content type, including through an alias.
function precedingType(call: CallExpression, receiver: Identifier, context: SecurityRuleContext) {
  const statement = call.parent;
  if ((!ts.isExpressionStatement(statement) && !ts.isReturnStatement(statement)) || !ts.isBlock(statement.parent))
    return;
  const siblings = statement.parent.statements;
  const previous = siblings[siblings.indexOf(statement) - 1];
  if (!previous || !ts.isExpressionStatement(previous)) return;
  const prior = responseChain(previous.expression);
  return ts.isIdentifier(prior.receiver) &&
    context.checker.getSymbolAtLocation(prior.receiver) === context.checker.getSymbolAtLocation(receiver)
    ? prior.type
    : undefined;
}

function expressResponseType(call: CallExpression, context: SecurityRuleContext) {
  if (!ts.isPropertyAccessExpression(call.expression) || ts.isOptionalChain(call)) return;
  const { receiver, type } = responseChain(call.expression.expression);
  if (!ts.isIdentifier(receiver)) return;
  const parameter = expressParameter(receiver, context);
  if (parameter) return { parameter, type: type ?? precedingType(call, receiver, context) };
}

export { expressResponseType };
