// `weak-hash`: a request credential (session token, Authorization header, API key) hashed with MD5
// or SHA-1. Checksums, ETags and cache keys over other data stay quiet: only the credential source
// makes the digest security-relevant. Passwords belong to weak-password-hash.
import { ts } from '../../performance/engine/compiler.js';
import { fileMentions, libraryInfo, nameWords, propertyKeyName, resolveConstant } from './shared.js';
import type { CallExpression, Expression, Node } from 'typescript';
import type { SecurityRuleContext, Trace } from '../../shared/types.js';

const ruleId = 'weak-hash';
const weakNodeAlgorithms = new Set(['md5', 'sha1']);
const weakWebAlgorithms = new Set(['sha-1']);
// Words in a request source's label that name a credential.
const credentialWords = new Set([
  'authorization',
  'bearer',
  'session',
  'sid',
  'token',
  'secret',
  'apikey',
  'credential',
  'credentials',
]);
// Tokens that carry no authority: pagination cursors and anti-forgery tokens.
const notCredentialWords = new Set(['page', 'cursor', 'continuation', 'next', 'csrf', 'xsrf', 'captcha']);
// Passwords are reported by weak-password-hash.
const passwordWords = new Set(['pass', 'password', 'passwd', 'pwd']);
// A digest stored under one of these names is a lookup or display value, not a security check.
const nonSecurityUsePattern = /cache|etag|checksum|bucket|shard|color|colour|avatar|gravatar/i;

function isCredentialLabel(label: string) {
  const words = nameWords(label.replaceAll(/api[-_]?key/gi, 'apikey'));
  if (words.some((word) => passwordWords.has(word) || notCredentialWords.has(word))) return false;
  return words.some((word) => credentialWords.has(word));
}

function weakAlgorithm(argument: Expression | undefined, context: SecurityRuleContext, algorithms: Set<string>) {
  if (!argument) return;
  let value = resolveConstant(argument, context.checker);
  // `subtle.digest({ name: 'SHA-1' }, data)`
  if (ts.isObjectLiteralExpression(value)) {
    const name = value.properties.find(
      (property) => ts.isPropertyAssignment(property) && propertyKeyName(property.name) === 'name',
    );
    if (!name || !ts.isPropertyAssignment(name)) return;
    value = resolveConstant(name.initializer, context.checker);
  }
  if (!ts.isStringLiteralLike(value)) return;
  const algorithm = value.text.toLowerCase();
  return algorithms.has(algorithm) ? value.text : undefined;
}

// `X.pipe(createHash('md5'))` hashes what X streams; for `Readable.from([a, b])` that is its items.
function pipedInputs(hashCall: CallExpression): Expression[] {
  const pipe = hashCall.parent;
  if (!pipe || !ts.isCallExpression(pipe) || pipe.arguments[0] !== hashCall) return [];
  const callee = ts.skipOuterExpressions(pipe.expression);
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'pipe') return [];
  const source = ts.skipOuterExpressions(callee.expression);
  if (ts.isCallExpression(source) && ts.isPropertyAccessExpression(source.expression)) {
    const from = source.expression;
    const items = source.arguments[0] && ts.skipOuterExpressions(source.arguments[0]);
    if (from.name.text === 'from' && from.expression.getText().endsWith('Readable') && items)
      return ts.isArrayLiteralExpression(items) ? [...items.elements] : [items];
  }
  return [source];
}

// `createHash('sha1').update(a).update(b).digest('hex')`: the outermost call of the chain and every
// update argument.
function updateChain(hashCall: CallExpression): { top: Node; updates: Expression[] } {
  const updates: Expression[] = [];
  let top: Node = hashCall;
  for (;;) {
    const access = top.parent;
    const call = access?.parent;
    if (!access || !ts.isPropertyAccessExpression(access) || access.expression !== top) break;
    if (!call || !ts.isCallExpression(call) || call.expression !== access) break;
    if (access.name.text === 'update' && call.arguments[0]) updates.push(call.arguments[0]);
    top = call;
  }
  return { top, updates };
}

// The variable, property or assignment target the finished digest is stored under.
function storedUnder(top: Node): string | undefined {
  let current = top;
  while (
    current.parent &&
    (ts.isParenthesizedExpression(current.parent) ||
      ts.isAsExpression(current.parent) ||
      ts.isAwaitExpression(current.parent))
  )
    current = current.parent;
  const parent = current.parent;
  if (!parent) return;
  if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  if (ts.isPropertyAssignment(parent)) return propertyKeyName(parent.name);
  if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken)
    return parent.left.getText();
}

interface WeakDigest {
  algorithm: string;
  top: Node;
  inputs: readonly Expression[];
}

function nodeDigest(call: CallExpression, context: SecurityRuleContext): WeakDigest | undefined {
  const info = libraryInfo(call, context);
  if (info?.module !== 'crypto' || (info.method ?? info.exported) !== 'createHash') return;
  const algorithm = weakAlgorithm(call.arguments[0], context, weakNodeAlgorithms);
  if (!algorithm) return;
  const { top, updates } = updateChain(call);
  return { algorithm, top, inputs: [...updates, ...pipedInputs(call)] };
}

// `crypto.subtle.digest('SHA-1', data)`, from the global or the `crypto` module's webcrypto.
function webDigest(call: CallExpression, context: SecurityRuleContext): WeakDigest | undefined {
  const callee = ts.skipOuterExpressions(call.expression);
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'digest') return;
  const receiver = ts.skipOuterExpressions(callee.expression);
  if (!ts.isPropertyAccessExpression(receiver) || receiver.name.text !== 'subtle') return;
  const algorithm = weakAlgorithm(call.arguments[0], context, weakWebAlgorithms);
  if (!algorithm || !call.arguments[1]) return;
  return { algorithm, top: call, inputs: [call.arguments[1]] };
}

function credentialTrace(inputs: readonly Expression[], context: SecurityRuleContext): Trace | undefined {
  for (const input of inputs) {
    const trace = context.taint.trace(input, 'sql');
    if (trace && isCredentialLabel(trace.label)) return trace;
  }
}

function checkWeakHash(call: CallExpression, context: SecurityRuleContext) {
  if (!fileMentions(context.sourceFile, ['md5', 'sha1', 'SHA-1', 'MD5', 'SHA1'])) return;
  const digest = nodeDigest(call, context) ?? webDigest(call, context);
  if (!digest) return;
  if (nonSecurityUsePattern.test(storedUnder(digest.top) ?? '')) return;
  const trace = credentialTrace(digest.inputs, context);
  if (!trace) return;
  context.report(
    call,
    ruleId,
    `\`${trace.label}\` is hashed with ${digest.algorithm}, whose collisions are practical to compute. Use SHA-256 or stronger, or HMAC-SHA-256 with a server key when the digest identifies a credential.`,
    undefined,
    { taint: trace },
  );
}

export { checkWeakHash };
