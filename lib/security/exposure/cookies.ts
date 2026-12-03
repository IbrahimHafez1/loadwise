// cookie-missing-security-flags: a session, token or auth cookie set without httpOnly, secure or
// sameSite.
import { ts } from '../../performance/engine/compiler.js';
import { importedFrom } from '../bindings.js';
import {
  unwrap,
  objectLiteralOf,
  findProperty,
  isFullyLiteral,
  isFalse,
  chainRootName,
  methodName,
} from './literals.js';
import type { CallExpression, Expression, Node, ObjectLiteralExpression, PropertyName } from 'typescript';
import type { CheckerAdapter, SecurityRuleContext } from '../../shared/types.js';

const ruleId = 'cookie-missing-security-flags';
const sensitiveNamePattern = /sess|sid|token|auth|jwt|refresh|access/i;
// Anti-forgery cookies are read by scripts on purpose.
const scriptReadableNamePattern = /csrf|xsrf/i;
const credentialNamePattern =
  /token|auth|jwt|refresh|access|secret|password|credential|(?:^|[_-])sid$|session(?:[_-]?id)?$/i;
const credentialValuePattern =
  /token|secret|password|passwd|pwd|credential|jwt|bearer|api[-_]?key|private[-_]?key|auth/i;
const responseNames = new Set(['res', 'response', 'reply']);
const sessionModules = new Set(['express-session', 'cookie-session', '@fastify/session', '@fastify/secure-session']);
// cookie-session reads its flags from the options themselves; the other session libraries from
// `cookie`.
const flagsAtTopLevel = new Set(['cookie-session']);
const deploymentReason = 'Only secure or sameSite is missing; confirm how the deployment sets them.';

interface CookieDefaults {
  httpOnlyDefault: boolean;
}

interface CookieFlagContext extends CookieDefaults {
  scriptReadable: boolean;
}

interface CookieAssessment {
  missing: string[];
  definite: boolean;
}

function nameOf(expression: Expression) {
  const node = unwrap(expression);
  if (!node) return '';
  if (ts.isStringLiteralLike(node) || ts.isIdentifier(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text;
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  return '';
}

function isSensitiveCookie(nameArgument: Expression, valueArgument: Expression) {
  const name = nameOf(nameArgument);
  return sensitiveNamePattern.test(name) || sensitiveNamePattern.test(nameOf(valueArgument));
}

function isNonPositiveLiteral(expression: Expression | undefined): boolean {
  const node = unwrap(expression);
  if (!node) return false;
  if (ts.isNumericLiteral(node)) return Number(node.text) <= 0;
  return (
    ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(unwrap(node.operand))
  );
}

function isEpochDate(expression: Expression | undefined): boolean {
  const node = unwrap(expression);
  if (!node || !ts.isNewExpression(node) || !ts.isIdentifier(node.expression) || node.expression.text !== 'Date') {
    return false;
  }
  const first = node.arguments?.[0] && unwrap(node.arguments[0]);
  return Boolean(first && ts.isNumericLiteral(first) && Number(first.text) === 0);
}

// Clearing a cookie on logout (`res.cookie('sid', '', { maxAge: 0 })` or `expires: new Date(0)`)
// deletes the cookie rather than setting a session.
function isClearingCookie(valueArgument: Expression, options: ObjectLiteralExpression | undefined): boolean {
  const value = unwrap(valueArgument);
  if (
    (ts.isStringLiteralLike(value) && value.text === '') ||
    value.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isIdentifier(value) && value.text === 'undefined')
  ) {
    return true;
  }
  if (!options) return false;
  const maxAge = findProperty(options, 'maxAge');
  if (maxAge && isNonPositiveLiteral(maxAge.value)) return true;
  const expires = findProperty(options, 'expires');
  return Boolean(expires && isEpochDate(expires.value));
}

// What a cookie options literal leaves out. `httpOnlyDefault` is true where the library already
// sets it.
function assess(
  options: ObjectLiteralExpression | undefined,
  { httpOnlyDefault, scriptReadable }: CookieFlagContext,
): CookieAssessment {
  const missing: string[] = [];
  let definite = false;
  const httpOnly = options && findProperty(options, 'httpOnly');
  if (!scriptReadable && (isFalse(httpOnly?.value) || (!httpOnly && !httpOnlyDefault))) {
    missing.push('httpOnly');
    definite = true;
  }
  const secure = options && findProperty(options, 'secure');
  if (!secure || isFalse(secure.value)) missing.push('secure');
  if (isFalse(secure?.value)) definite = true;
  const sameSite = options && findProperty(options, 'sameSite');
  if (!sameSite || isFalse(sameSite.value)) missing.push('sameSite');
  return { missing, definite };
}

const flagGuidance: Record<string, string> = {
  httpOnly: '`httpOnly: true` so scripts cannot read it',
  secure: '`secure: true` in production',
  sameSite: "`sameSite: 'lax'` or stricter",
};

function joinList(items: string[]) {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

export function isScriptReadableCookieName(expression: Expression): boolean {
  return scriptReadableNamePattern.test(nameOf(expression));
}

function isNullishLiteral(expression: Expression): boolean {
  const node = unwrap(expression);
  return node.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(node) && node.text === 'undefined');
}

function propertyNameOf(name: PropertyName): string {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) return name.text;
  if (ts.isComputedPropertyName(name)) return nameOf(name.expression);
  return '';
}

function isNonCredentialMetadataValue(expression: Expression): boolean {
  const node = unwrap(expression);
  if (credentialValuePattern.test(nameOf(node))) return false;
  if (!ts.isObjectLiteralExpression(node)) return true;
  for (const property of node.properties) {
    if (ts.isPropertyAssignment(property)) {
      const propName = propertyNameOf(property.name);
      if (credentialValuePattern.test(propName) || !isNonCredentialMetadataValue(property.initializer)) {
        return false;
      }
    } else if (ts.isShorthandPropertyAssignment(property) && credentialValuePattern.test(property.name.text)) {
      return false;
    } else if (ts.isSpreadAssignment(property) && !isNonCredentialMetadataValue(property.expression)) {
      return false;
    }
  }
  return true;
}

function isSerializedMetadata(expression: Expression | undefined, checker: CheckerAdapter, depth = 0): boolean {
  if (!expression || depth > 4) return false;
  const node = unwrap(expression);
  if (ts.isIdentifier(node)) {
    const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
    if (!declaration || !ts.isVariableDeclaration(declaration) || !(declaration.parent.flags & ts.NodeFlags.Const)) {
      return false;
    }
    return isSerializedMetadata(declaration.initializer, checker, depth + 1);
  }
  if (ts.isConditionalExpression(node)) {
    const whenTrueNullish = isNullishLiteral(node.whenTrue);
    const whenFalseNullish = isNullishLiteral(node.whenFalse);
    if (whenTrueNullish && whenFalseNullish) return false;
    return (
      (whenTrueNullish || isSerializedMetadata(node.whenTrue, checker, depth + 1)) &&
      (whenFalseNullish || isSerializedMetadata(node.whenFalse, checker, depth + 1))
    );
  }
  if (!ts.isCallExpression(node)) return false;
  const callee = unwrap(node.expression);
  if (ts.isIdentifier(callee) && callee.text === 'encodeURIComponent' && node.arguments.length >= 1) {
    return isSerializedMetadata(node.arguments[0], checker, depth + 1);
  }
  if (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === 'JSON' &&
    callee.name.text === 'stringify' &&
    node.arguments.length >= 1
  ) {
    return isNonCredentialMetadataValue(node.arguments[0]);
  }
  return false;
}

function isScriptReadableMetadataCookie(
  nameArgument: Expression,
  valueArgument: Expression,
  options: ObjectLiteralExpression | undefined,
  checker: CheckerAdapter,
): boolean {
  if (!options || !isFalse(findProperty(options, 'httpOnly')?.value)) return false;
  if (credentialNamePattern.test(nameOf(nameArgument))) return false;
  return isSerializedMetadata(valueArgument, checker);
}

function report(node: Node, context: SecurityRuleContext, assessment: CookieAssessment) {
  if (!assessment.missing.length) return;
  const flags = assessment.missing.join(', ');
  const guidance = joinList(assessment.missing.map((flag) => flagGuidance[flag] ?? flag));
  const message = `This session cookie is set without ${flags}. Add ${guidance}.`;
  context.report(node, ruleId, message, assessment.definite ? undefined : deploymentReason);
}

// `res.cookie(name, value, options)`, `reply.setCookie(...)`, `ctx.cookies.set(...)`,
// `cookie.serialize(...)`.
function cookieCallForm(call: CallExpression, context: SecurityRuleContext): CookieDefaults | undefined {
  const callee = unwrap(call.expression);
  if (!ts.isPropertyAccessExpression(callee) || call.arguments.length < 2) {
    return serializeForm(call, context);
  }
  const method = callee.name.text;
  const receiver = unwrap(callee.expression);
  if (method === 'cookie' && responseNames.has(chainRootName(receiver) ?? '')) return { httpOnlyDefault: false };
  if (method === 'setCookie') return { httpOnlyDefault: false };
  if (method === 'set' && ts.isPropertyAccessExpression(receiver) && receiver.name.text === 'cookies')
    return { httpOnlyDefault: true };
  return serializeForm(call, context);
}

function serializeForm(call: CallExpression, context: SecurityRuleContext): CookieDefaults | undefined {
  if (call.arguments.length < 2) return;
  const callee = unwrap(call.expression);
  if (ts.isPropertyAccessExpression(callee) && callee.name.text !== 'serialize') return;
  const info = context.libraryCall(call);
  const isSerialize = info?.module === 'cookie' && (info.method === 'serialize' || info.exported === 'serialize');
  return isSerialize ? { httpOnlyDefault: false } : undefined;
}

function checkCookieCall(call: CallExpression, context: SecurityRuleContext) {
  const form = cookieCallForm(call, context);
  if (!form) return;
  const [nameArgument, valueArgument, optionsArgument] = call.arguments;
  if (!isSensitiveCookie(nameArgument, valueArgument)) return;
  let options: ObjectLiteralExpression | undefined;
  if (optionsArgument) {
    options = objectLiteralOf(optionsArgument, context.checker);
    if (!options || !isFullyLiteral(options)) return;
  }
  if (isClearingCookie(valueArgument, options)) return;
  const scriptReadable =
    scriptReadableNamePattern.test(nameOf(nameArgument)) ||
    isScriptReadableMetadataCookie(nameArgument, valueArgument, options, context.checker);
  const callee = unwrap(call.expression);
  report(
    ts.isPropertyAccessExpression(callee) ? callee.name : callee,
    context,
    assess(options, { ...form, scriptReadable }),
  );
}

function sessionOptions(call: CallExpression, context: SecurityRuleContext) {
  const callee = unwrap(call.expression);
  let factory = ts.isIdentifier(callee) ? callee : undefined;
  let optionsArgument = call.arguments[0];
  const plugin = unwrap(call.arguments[0]);
  if (methodName(call) === 'register' && plugin && ts.isIdentifier(plugin)) {
    factory = plugin;
    optionsArgument = call.arguments[1];
  }
  const module = factory && importedFrom(factory, context.checker)?.module;
  if (!module || !sessionModules.has(module)) return;
  return { options: objectLiteralOf(optionsArgument, context.checker), module };
}

// Session middleware options: `session({ cookie: { secure: false } })`.
function checkSessionCall(call: CallExpression, context: SecurityRuleContext) {
  const session = sessionOptions(call, context);
  if (!session?.options || !isFullyLiteral(session.options)) return;
  const flagged = flagsAtTopLevel.has(session.module)
    ? { node: call, options: session.options }
    : (() => {
        const cookie = findProperty(session.options, 'cookie');
        const options = cookie && objectLiteralOf(cookie.value, context.checker);
        return options && { node: cookie.property, options };
      })();
  if (!flagged || !isFullyLiteral(flagged.options)) return;
  report(flagged.node, context, assess(flagged.options, { httpOnlyDefault: true, scriptReadable: false }));
}

function checkCall(call: CallExpression, context: SecurityRuleContext) {
  checkCookieCall(call, context);
  checkSessionCall(call, context);
}

export { checkCall };
