import { ts } from '../performance/engine/compiler.js';
import { effectiveProperty, isUnshadowedGlobal, symbolOf, unwrapExpression } from '../shared/analysis/ast-semantics.js';
import { importedFrom } from './bindings.js';
import type { CallExpression, Expression, ObjectLiteralExpression } from 'typescript';
import type { SecurityRuleContext } from '../shared/types.js';

const methods = new Set(['get', 'head', 'options', 'delete', 'post', 'put', 'patch', 'request']);
const axiosBodyMethods = new Set(['post', 'put', 'patch', 'postForm', 'putForm', 'patchForm']);

function option(object: ObjectLiteralExpression, name: string) {
  const property = effectiveProperty(object, name, { guardSpreadGetters: true });
  if (!property || property === 'unknown') return;
  if (ts.isShorthandPropertyAssignment(property)) return property.name;
  if (ts.isPropertyAssignment(property)) return unwrapExpression(property.initializer);
}

// Only a literal (possibly behind an immutable scalar binding) proves that redirects are disabled.
function scalar(expression: Expression | undefined, context: SecurityRuleContext) {
  let value = expression && unwrapExpression(expression);
  const seen = new Set<Expression>();
  while (value && ts.isIdentifier(value)) {
    if (seen.has(value)) return;
    seen.add(value);
    const declaration = symbolOf(value, context.checker)?.valueDeclaration;
    if (!declaration || !ts.isVariableDeclaration(declaration) || !(declaration.parent.flags & ts.NodeFlags.Const))
      return;
    value = declaration.initializer && unwrapExpression(declaration.initializer);
  }
  return value;
}

// Got skips an undefined override and keeps the earlier configuration's value.
function isKnownUndefined(expression: Expression, context: SecurityRuleContext) {
  const value = unwrapExpression(expression);
  return ts.isVoidExpression(value) || isUnshadowedGlobal(value, 'undefined', context.checker);
}

function clientCall(call: CallExpression, context: SecurityRuleContext) {
  const callee = unwrapExpression(call.expression);
  if (isUnshadowedGlobal(callee, 'fetch', context.checker)) return { client: 'fetch', method: 'fetch' };
  const receiver = ts.isPropertyAccessExpression(callee) ? callee.expression : callee;
  const binding = importedFrom(receiver, context.checker);
  if (!binding?.module) return;
  const member = ts.isPropertyAccessExpression(callee);
  const namespace =
    binding.exported === '*' ||
    binding.exported === 'default' ||
    (binding.module === 'got' && binding.exported === 'got');
  if (member && !namespace) return;
  const method = member ? callee.name.text : binding.exported;
  if (!method) return;
  if ((binding.module === 'undici' && method === 'fetch') || (binding.module === 'node-fetch' && method === 'default'))
    return { client: 'fetch', method: 'fetch' };
  if (binding.module !== 'axios' && binding.module !== 'got') return;
  if (
    method !== 'default' &&
    method !== '*' &&
    !(binding.module === 'got' && method === 'got') &&
    !methods.has(method) &&
    !(binding.module === 'axios' && axiosBodyMethods.has(method))
  )
    return;
  return { client: binding.module, method };
}

export function checkSsrfRedirectCall(call: CallExpression, context: SecurityRuleContext) {
  const target = clientCall(call, context);
  if (!target || !call.arguments[0]) return;
  const first = unwrapExpression(call.arguments[0]);
  const configFirst = (target.client === 'axios' || target.client === 'got') && ts.isObjectLiteralExpression(first);
  const url = configFirst ? option(first, 'url') : first;
  if (!url || ts.isStringLiteralLike(url)) return;
  const index = target.client === 'axios' && axiosBodyMethods.has(target.method) ? 2 : 1;
  const secondArgument = call.arguments[configFirst && target.client === 'got' ? 1 : index];
  // Got merges the second options object after the first, so it takes precedence.
  const configs = [secondArgument && unwrapExpression(secondArgument), configFirst ? first : undefined];
  const setting = (key: string) => {
    for (const config of configs) {
      const value = config && ts.isObjectLiteralExpression(config) ? option(config, key) : undefined;
      if (!value || isKnownUndefined(value, context)) continue;
      return scalar(value, context);
    }
  };
  const key = target.client === 'axios' ? 'maxRedirects' : target.client === 'got' ? 'followRedirect' : 'redirect';
  const value = setting(key);
  const gotBudget = target.client === 'got' ? setting('maxRedirects') : undefined;
  if (
    (value &&
      ((target.client === 'axios' && ts.isNumericLiteral(value) && Number(value.text) === 0) ||
        (target.client === 'got' && value.kind === ts.SyntaxKind.FalseKeyword) ||
        (target.client === 'fetch' && ts.isStringLiteralLike(value) && ['manual', 'error'].includes(value.text)))) ||
    (gotBudget && ts.isNumericLiteral(gotBudget) && Number(gotBudget.text) === 0)
  )
    return;
  const trace = context.taint.trace(url, 'url');
  if (!trace) return;
  context.report(
    call,
    'ssrf-redirect-bypass',
    'This request uses a request-derived URL without a visible policy disabling automatic redirects. Check each redirect destination or disable automatic redirects for this client.',
    undefined,
    { taint: trace },
  );
}
