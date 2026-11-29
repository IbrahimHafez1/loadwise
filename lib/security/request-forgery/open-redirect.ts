// open-redirect: a response redirect whose target site a link can choose.
import { ts } from '../../performance/engine/compiler.js';
import { importedFrom } from '../bindings.js';
import {
  strip,
  scopeOf,
  nameText,
  propertyValue,
  isResponseReceiver,
  isGlobalIdentifier,
  hopReason,
  calleeName,
  isRelativeRedirect,
  isProjectValidated,
  isHostHeader,
  isAllowedHost,
} from './shared.js';
import { staticPropertyName } from '../../shared/analysis/ast-semantics.js';
import { isGuardedByCondition } from '../taint/guards.js';
import { isUrlConstructor } from '../taint/url-parts.js';
import { queryOnlyRedirect } from './open-redirect-query.js';
import type {
  CallExpression,
  Expression,
  Node,
  ReturnStatement,
  SignatureDeclaration,
  TemplateExpression,
} from 'typescript';
import type { CheckerAdapter, SecurityRuleContext, SymbolAdapter, Trace } from '../../shared/types.js';

const ruleId = 'open-redirect';
const message = (label: string) =>
  `The redirect target comes from \`${label}\`, so a link to this endpoint can send users to any site. Accept only relative paths (\`/\` but not \`//\`, \`\\\` or a tab) or hosts from an allowlist.`;
const refererReason =
  "The target is the Referer header, which the user's own browser sets; confirm no page lets others choose it.";
// Project helpers that check or sanitize a URL (see lib/shared/analysis/function-summaries.ts).
const validatedKinds = ['url'];
const refererLabel = /refer+er/i;
const requestPathReason =
  "The target is built from the request's own path, which starts at this site; confirm no proxy forwards absolute-form request lines.";
const configuredOriginReason =
  'The redirect compares the parsed target origin with a configured URL and only changes query parameters. Confirm that the configured URL is the trusted site URL.';
const namedValidationReason =
  'The target went through a validation helper (named like valid/allow/safe/trusted/site-url/resolve-redirect) before the redirect; confirm it rejects other hosts.';
const requestPathLabel = /\.(?:path|pathname|originalUrl)$/;
// A helper whose name says it validates or allowlists, such as `isValidReturnTo` or
// `resolveLoginRedirect`.
const validationName = /valid|allow|safe|trusted|siteurl|sameorigin|resolve\w*redirect/i;
const substringChecks = new Set(['includes', 'indexOf']);

// Modules whose `redirect(url)` export sends a redirect response.
const redirectModules = new Set([
  '@remix-run/node',
  '@remix-run/server-runtime',
  '@remix-run/cloudflare',
  'react-router',
  'react-router-dom',
  'next/navigation',
]);
const headerSetters = new Set(['setHeader', 'header', 'set', 'append']);

function isNumeric(node: Expression, checker: CheckerAdapter) {
  const value = strip(node);
  if (ts.isNumericLiteral(value)) return true;
  return Boolean(checker.getTypeAtLocation(value).flags & ts.TypeFlags.NumberLike);
}

// `res.redirect(url)`, `res.redirect(301, url)` and Fastify 5's `reply.redirect(url, 301)`.
function redirectTarget(call: CallExpression, checker: CheckerAdapter): Expression | undefined {
  const [first, second] = call.arguments;
  if (!first) return;
  return second && isNumeric(first, checker) ? second : first;
}

function isLocationName(node: Expression | undefined) {
  const value = strip(node);
  return Boolean(value && ts.isStringLiteralLike(value) && value.text.toLowerCase() === 'location');
}

function locationHeader(headers: Expression | undefined): Expression | undefined {
  const literal = strip(headers);
  if (!literal || !ts.isObjectLiteralExpression(literal)) return;
  for (const property of literal.properties) {
    if (nameText(property.name)?.toLowerCase() !== 'location') continue;
    if (ts.isPropertyAssignment(property)) return property.initializer;
    if (ts.isShorthandPropertyAssignment(property)) return property.name;
  }
}

// The redirect target of a call, or undefined when the call is not a redirect.
function targetOf(call: CallExpression, context: SecurityRuleContext): Expression | undefined {
  const callee = strip(call.expression);
  if (ts.isIdentifier(callee)) {
    const binding = importedFrom(callee, context.checker);
    return binding && redirectModules.has(binding.module) && binding.exported === 'redirect'
      ? call.arguments[0]
      : undefined;
  }
  if (!ts.isPropertyAccessExpression(callee)) return;
  const method = callee.name.text;
  const receiver = strip(callee.expression);
  if (method === 'redirect' && ts.isIdentifier(receiver)) {
    if (receiver.text === 'Response' && isGlobalIdentifier(receiver, context.checker)) return call.arguments[0];
    const binding = importedFrom(receiver, context.checker);
    if (binding?.module === 'next/server' && binding.exported === 'NextResponse') return call.arguments[0];
  }
  if (!isResponseReceiver(receiver)) return;
  if (method === 'redirect') return redirectTarget(call, context.checker);
  if (method === 'location') return call.arguments[0];
  if (headerSetters.has(method) && isLocationName(call.arguments[0])) return call.arguments[1];
  if (method === 'writeHead') return locationHeader(call.arguments.at(-1));
}

// A NestJS handler decorated with `@Redirect()` redirects to the `url` it returns.
function nestRedirectTarget(statement: ReturnStatement, context: SecurityRuleContext): Expression | undefined {
  const value = statement.expression && strip(statement.expression);
  if (!value || !ts.isObjectLiteralExpression(value)) return;
  const method = ts.findAncestor(statement, ts.isFunctionLike);
  if (!method || !ts.isMethodDeclaration(method)) return;
  const decorated = (ts.getDecorators(method) ?? []).some((decorator) => {
    const call = decorator.expression;
    if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression)) return false;
    const binding = importedFrom(call.expression, context.checker);
    return binding?.module === '@nestjs/common' && binding.exported === 'Redirect';
  });
  return decorated ? propertyValue(value, 'url') : undefined;
}

// A path that starts with one `/` and a literal character that is not `/` or `\` cannot leave the
// site. A relative path such as `original?` also stays on the site: a scheme would need a `:`
// before the first separator.
const fixedPathStart = /^(?:\/[^/\\]|[\w.~-]+[/?#])/;
const leadingSlashStrip = /^\^\[(?:\\?\/\\\\|\\\\\\?\/)\]\+/;
const dependencyPath = /[\\/]node_modules[\\/]/;

function stripsLeadingSlashes(node: Expression) {
  const call = strip(node);
  if (!ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression)) return false;
  if (call.expression.name.text !== 'replace' && call.expression.name.text !== 'replaceAll') return false;
  const pattern = call.arguments[0] && strip(call.arguments[0]);
  const replacement = call.arguments[1] && strip(call.arguments[1]);
  if (!replacement || !ts.isStringLiteralLike(replacement) || replacement.text !== '') return false;
  return (
    pattern !== undefined && ts.isRegularExpressionLiteral(pattern) && leadingSlashStrip.test(pattern.text.slice(1))
  );
}

// Whether the expression always starts with a fixed single `/` path segment, or `'/' +
// x.replace(/^\/+/, '')`.
function startsWithFixedPath(node: Expression, context: SecurityRuleContext): boolean {
  const value = strip(node);
  if (ts.isStringLiteralLike(value)) return fixedPathStart.test(value.text);
  if (ts.isTemplateExpression(value)) {
    return fixedPathStart.test(value.head.text) || startsWithFixedConstant(value, context);
  }
  if (!ts.isBinaryExpression(value) || value.operatorToken.kind !== ts.SyntaxKind.PlusToken) return false;
  const left = strip(value.left);
  const isBareSlash = ts.isStringLiteralLike(left) && left.text === '/';
  return startsWithFixedPath(left, context) || (isBareSlash && stripsLeadingSlashes(value.right));
}

// `${MOBILE_REDIRECT}?...`: the template opens with a constant string, so the site is fixed in
// code.
function startsWithFixedConstant(template: TemplateExpression, context: SecurityRuleContext) {
  if (!context || template.head.text !== '') return false;
  const first = strip(template.templateSpans[0].expression);
  if (!ts.isIdentifier(first)) return false;
  const { checker } = context;
  const symbol = checker.getSymbolAtLocation(first);
  const declaration =
    symbol && (symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol).valueDeclaration;
  const initializer =
    declaration && ts.isVariableDeclaration(declaration) && declaration.parent.flags & ts.NodeFlags.Const
      ? declaration.initializer
      : undefined;
  const literal = initializer && strip(initializer);
  return Boolean(literal && ts.isStringLiteralLike(literal) && /^[^/\\]/.test(literal.text));
}

function returnedExpressions(declaration: SignatureDeclaration): (Expression | undefined)[] {
  const body = 'body' in declaration ? declaration.body : undefined;
  if (!body) return [];
  if (!ts.isBlock(body)) return [body];
  const found: (Expression | undefined)[] = [];
  (function visit(node: Node): void {
    if (ts.isReturnStatement(node)) found.push(node.expression);
    if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit);
  })(body);
  return found;
}

// `res.redirect(formatPath(next))`: a same-project helper whose every return is a fixed-prefix path
// (one hop).
function isFixedPathHelperCall(target: Expression, context: SecurityRuleContext) {
  const call = strip(target);
  if (!ts.isCallExpression(call)) return false;
  const declaration = context.checker.getResolvedSignature(call)?.declaration;
  if (!declaration || !ts.isFunctionLike(declaration)) return false;
  const file = declaration.getSourceFile();
  if (file.isDeclarationFile || dependencyPath.test(file.fileName)) return false;
  const returned = returnedExpressions(declaration);
  return returned.length > 0 && returned.every((expression) => expression && startsWithFixedPath(expression, context));
}

function identifierSymbols(expression: Expression, checker: CheckerAdapter): Set<SymbolAdapter> {
  const symbols = new Set<SymbolAdapter>();
  (function visit(node: Node): void {
    if (ts.isIdentifier(node) && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)) {
      const symbol = checker.getSymbolAtLocation(node);
      if (symbol) symbols.add(symbol);
    }
    ts.forEachChild(node, visit);
  })(expression);
  return symbols;
}

function isParameterOf(node: Node, declaration: SignatureDeclaration, checker: CheckerAdapter) {
  if (!ts.isIdentifier(node)) return false;
  const symbolDeclaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
  return Boolean(symbolDeclaration && declaration.parameters.some((parameter) => parameter === symbolDeclaration));
}

// `.includes(allowed)` on the URL parameter itself also accepts
// `https://evil.com/?https://allowed.com`.
function usesSubstringCheck(call: CallExpression, checker: CheckerAdapter) {
  const declaration = checker.getResolvedSignature(call)?.declaration;
  if (!declaration || !ts.isFunctionLike(declaration)) return false;
  const body = 'body' in declaration ? declaration.body : undefined;
  if (!body) return false;
  return Boolean(
    (function visit(node: Node): boolean | undefined {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const receiver = strip(node.expression.expression);
        if (substringChecks.has(node.expression.name.text) && isParameterOf(receiver, declaration, checker))
          return true;
      }
      return ts.forEachChild(node, visit);
    })(body),
  );
}

function assignedSymbol(call: CallExpression, checker: CheckerAdapter): SymbolAdapter | undefined {
  const parent = call.parent;
  if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return checker.getSymbolAtLocation(parent.name);
  const isAssignment = ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
  if (isAssignment && ts.isIdentifier(parent.left)) return checker.getSymbolAtLocation(parent.left);
}

// Whether, before the redirect, a helper named like a validator received the target's value or
// produced it.
function isPassedToNamedValidator(sink: Node, target: Expression, checker: CheckerAdapter) {
  const targetSymbols = identifierSymbols(target, checker);
  const scope = scopeOf(sink);
  const sinkStart = sink.getStart();
  return Boolean(
    (function visit(node: Node): boolean | undefined {
      if (node.getStart() >= sinkStart) return false;
      if (
        ts.isCallExpression(node) &&
        validationName.test(calleeName(node) ?? '') &&
        !usesSubstringCheck(node, checker)
      ) {
        const assigned = assignedSymbol(node, checker);
        const producesTarget = assigned !== undefined && targetSymbols.has(assigned);
        const receivesTarget = node.arguments.some((argument: Expression) =>
          [...identifierSymbols(argument, checker)].some((symbol) => targetSymbols.has(symbol)),
        );
        if (producesTarget || receivesTarget) return true;
      }
      return ts.forEachChild(node, visit);
    })(scope),
  );
}

function contextualReasonFor(node: Node, target: Expression, trace: Trace, context: SecurityRuleContext) {
  if (isPassedToNamedValidator(node, target, context.checker)) return namedValidationReason;
  if (requestPathLabel.test(trace.label)) return requestPathReason;
}

const allowlistMethods = new Set(['includes', 'has']);
const originFields = new Set(['origin', 'hostname', 'host']);

// `new URL(target, base)`: whether the parsed string is the redirect target.
function parsesTarget(
  node: Expression | undefined,
  targetSymbols: ReadonlySet<SymbolAdapter>,
  checker: CheckerAdapter,
) {
  if (!node || !ts.isNewExpression(node) || !isUrlConstructor(strip(node.expression), checker)) return undefined;
  const urlArg = node.arguments?.[0];
  return Boolean(urlArg && [...identifierSymbols(urlArg, checker)].some((s) => targetSymbols.has(s)));
}

// `host` in `const { host } = new URL(target, base)`.
function destructuredOriginMatchesTarget(
  side: Expression,
  targetSymbols: ReadonlySet<SymbolAdapter>,
  checker: CheckerAdapter,
): boolean {
  if (!ts.isIdentifier(side)) return false;
  const decl = checker.getSymbolAtLocation(side)?.valueDeclaration;
  if (!decl || !ts.isBindingElement(decl) || !ts.isObjectBindingPattern(decl.parent)) return false;
  const field = decl.propertyName ? staticPropertyName(decl.propertyName) : side.text;
  const variable = decl.parent.parent;
  if (field === undefined || !originFields.has(field) || !ts.isVariableDeclaration(variable)) return false;
  if (!(variable.parent.flags & ts.NodeFlags.Const)) return false;
  return parsesTarget(variable.initializer && strip(variable.initializer), targetSymbols, checker) === true;
}

function originPropertyMatchesTarget(
  side: Expression,
  targetSymbols: ReadonlySet<SymbolAdapter>,
  checker: CheckerAdapter,
): boolean {
  if (destructuredOriginMatchesTarget(side, targetSymbols, checker)) return true;
  if (!ts.isPropertyAccessExpression(side) || !originFields.has(side.name.text)) return false;
  const receiver = strip(side.expression);
  if (ts.isIdentifier(receiver)) {
    const decl = checker.getSymbolAtLocation(receiver)?.valueDeclaration;
    const init = decl && ts.isVariableDeclaration(decl) && decl.initializer ? strip(decl.initializer) : undefined;
    const parsed = parsesTarget(init, targetSymbols, checker);
    if (parsed !== undefined) return parsed;
  }
  const parsed = parsesTarget(receiver, targetSymbols, checker);
  if (parsed !== undefined) return parsed;
  return [...identifierSymbols(receiver, checker)].some((s) => targetSymbols.has(s));
}

// `url`, `url.href` and `url.toString()`: the parsed URL whose host a guard may have checked.
function parsedUrlTarget(target: Expression): Expression {
  const value = strip(target);
  if (ts.isPropertyAccessExpression(value) && value.name.text === 'href') return value.expression;
  if (
    ts.isCallExpression(value) &&
    value.arguments.length === 0 &&
    ts.isPropertyAccessExpression(value.expression) &&
    value.expression.name.text === 'toString'
  )
    return value.expression.expression;
  return value;
}

function isOriginOrAllowlistGuarded(node: Node, target: Expression, checker: CheckerAdapter): boolean {
  const targetSymbols = identifierSymbols(target, checker);
  if (!targetSymbols.size) return false;
  return isGuardedByCondition(node, (condition, truth) => {
    if (truth && ts.isCallExpression(condition) && ts.isPropertyAccessExpression(condition.expression)) {
      const method = condition.expression.name.text;
      const arg = condition.arguments[0] && strip(condition.arguments[0]);
      if (
        allowlistMethods.has(method) &&
        arg &&
        ([...identifierSymbols(arg, checker)].some((s) => targetSymbols.has(s)) ||
          originPropertyMatchesTarget(arg, targetSymbols, checker))
      ) {
        return true;
      }
    }
    if (ts.isBinaryExpression(condition)) {
      const operator = condition.operatorToken.kind;
      const matchesOriginEquality = truth
        ? operator === ts.SyntaxKind.EqualsEqualsEqualsToken || operator === ts.SyntaxKind.EqualsEqualsToken
        : operator === ts.SyntaxKind.ExclamationEqualsEqualsToken || operator === ts.SyntaxKind.ExclamationEqualsToken;
      if (matchesOriginEquality) {
        const sides = [strip(condition.left), strip(condition.right)];
        return sides.some((side) => originPropertyMatchesTarget(side, targetSymbols, checker));
      }
    }
    return false;
  });
}

function reportTarget(node: Node, target: Expression, context: SecurityRuleContext) {
  if (startsWithFixedPath(target, context) || isFixedPathHelperCall(target, context)) return;
  const control = context.taint.urlControl(target);
  if (!control || (control.part === 'path' && !control.rawPathname)) return;
  const { trace } = control;
  // The victim's browser sends its own Host header, so a host taken from it cannot point elsewhere.
  if (isHostHeader(trace)) return;
  if (
    isRelativeRedirect(node, target, context) ||
    isProjectValidated(node, target, validatedKinds, context) ||
    isOriginOrAllowlistGuarded(node, target, context.checker) ||
    isAllowedHost(node, parsedUrlTarget(target), context, false)
  )
    return;
  const queryProof = queryOnlyRedirect(node, target, context);
  if (queryProof === 'fixed') return;
  const reason =
    queryProof === 'configured'
      ? configuredOriginReason
      : (hopReason(trace) ??
        (refererLabel.test(trace.label) ? refererReason : undefined) ??
        contextualReasonFor(node, target, trace, context));
  context.report(node, ruleId, message(trace.label), reason, { taint: trace });
}

function checkRedirectCall(call: CallExpression, context: SecurityRuleContext) {
  const target = targetOf(call, context);
  if (target) reportTarget(call, target, context);
}

function checkNestRedirect(statement: ReturnStatement, context: SecurityRuleContext) {
  const target = nestRedirectTarget(statement, context);
  if (target) reportTarget(statement, target, context);
}

export { checkRedirectCall, checkNestRedirect };
