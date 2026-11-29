import { ts } from '../engine/compiler.js';
import { rootRelativePath } from './node-fs-context.js';
import { classifyExecutionContext, hasUseClientDirective } from '../../shared/analysis/execution-context.js';
import {
  effectiveProperty,
  isEffectivelySet,
  isUnshadowedGlobal,
  resolveImportedBinding,
  staticFalsy,
  staticMemberName,
  staticPropertyName,
  unwrapExpression,
} from '../../shared/analysis/ast-semantics.js';
import type {
  CallExpression,
  ClassLikeDeclaration,
  Expression,
  Identifier,
  NewExpression,
  Node,
  ObjectLiteralExpression,
  PropertyAccessExpression,
  PropertyDeclaration,
  SourceFile,
  VariableDeclaration,
} from 'typescript';
import type { CheckerAdapter, PerformanceRuleContext, RuleContext } from '../../shared/types.js';
import type { HttpCallDescription } from '../types/http-call.js';

const rule = 'http-call-without-timeout';
const axiosMethods: Record<string, { optionsIndex: number }> = {
  get: { optionsIndex: 1 },
  delete: { optionsIndex: 1 },
  head: { optionsIndex: 1 },
  options: { optionsIndex: 1 },
  request: { optionsIndex: 0 },
  post: { optionsIndex: 2 },
  put: { optionsIndex: 2 },
  patch: { optionsIndex: 2 },
};
const clientExtensions = /\.[jt]sx$/i;
const testFile =
  /(?:\/(?:__tests__|__fixtures__|__mocks__|e2e|playwright|cypress)\/|\.(?:test|spec|e2e|e2e-spec|itest|e2e-test)\.[cm]?[jt]sx?$)/;
const clientOnlyDirectory = /\/client-only\//;
// Narrower than a CLI path: a command-line client that calls a server can still hang on it.
const toolingPath =
  /(?:^|\/)(?:scripts?|tools?|tooling)\/|(?:^|\/)[\w.-]*(?:release|generator)[\w.-]*\/|(?:^|\/)(?:export|generate|make|backup|migrate|seed|release)[A-Z_.-][^/]*$/;
const sdkPath = /(?:^|\/)(?:[\w.-]+-)?sdk\//;
const loopbackUrl = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?:[:/]|$)/i;
// Fetch options that only the browser acts on; Node's fetch ignores them.
const browserOnlyFetchOptions = new Set(['mode', 'credentials']);
const timerDeadline = /\b(?:setTimeout|AbortSignal\.timeout)\(/;
// React forbids hooks in server components, so a module that imports one renders in the browser.
const reactHooks = new Set([
  'useState',
  'useEffect',
  'useLayoutEffect',
  'useCallback',
  'useRef',
  'useMemo',
  'useReducer',
  'useContext',
  'useTransition',
]);
const browserGlobals = new Set(['window', 'document']);
const clientFiles = new WeakMap<SourceFile, boolean>();
const defaultTimeoutFiles = new WeakMap<SourceFile, boolean>();

// The signals beside a call that explain why a missing limit may be fine.
interface TimeoutEvidence {
  raced: boolean;
  browserOptions: boolean;
}

// A variable or private field that holds a client, as one of its uses.
type ClientUse = Identifier | PropertyAccessExpression;

// Syntactic shape of a call this rule cares about: which argument holds the options and which keys
// count as a limit.
function describeCall(
  call: CallExpression,
  isAxiosReceiver: (receiver: Identifier) => boolean = (receiver) => receiver.text === 'axios',
): HttpCallDescription | undefined {
  const callee = unwrapExpression(call.expression);
  if (ts.isIdentifier(callee) && callee.text === 'fetch') {
    return { library: 'fetch', receiver: callee, optionsIndex: 1, limitKeys: ['signal'], limitProperty: 'signal' };
  }
  if (ts.isIdentifier(callee) && isAxiosReceiver(callee)) {
    const [first] = call.arguments;
    const optionsIndex = first && ts.isObjectLiteralExpression(unwrapExpression(first)) ? 0 : 1;
    return {
      library: 'axios',
      receiver: callee,
      optionsIndex,
      limitKeys: ['timeout', 'signal'],
      limitProperty: 'timeout',
    };
  }
  if (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) {
    const method = staticMemberName(callee);
    const receiver = unwrapExpression(callee.expression);
    if (!method || !Object.hasOwn(axiosMethods, method) || !ts.isIdentifier(receiver) || !isAxiosReceiver(receiver)) {
      return;
    }
    return {
      library: 'axios',
      receiver,
      optionsIndex: axiosMethods[method].optionsIndex,
      limitKeys: ['timeout', 'signal'],
      limitProperty: 'timeout',
    };
  }
}

function importsClientModule(sourceFile: SourceFile): boolean {
  return sourceFile.statements.some((statement) => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) return false;
    const specifier = statement.moduleSpecifier.text;
    if (specifier === 'client-only') return true;
    const bindings = statement.importClause?.namedBindings;
    if (specifier !== 'react' || statement.importClause?.isTypeOnly || !bindings || !ts.isNamedImports(bindings)) {
      return false;
    }
    return bindings.elements.some(
      (element) => !element.isTypeOnly && reactHooks.has((element.propertyName ?? element.name).text),
    );
  });
}

function isImmediatelyInvoked(node: Node): boolean {
  let expression = node;
  while (ts.isParenthesizedExpression(expression.parent)) expression = expression.parent;
  return ts.isCallExpression(expression.parent) && expression.parent.expression === expression;
}

// Unguarded `window.x` or `document.x` while the module loads throws in Node, so the file only runs
// in a browser.
function readsBrowserGlobalOnLoad(sourceFile: SourceFile, checker: CheckerAdapter): boolean {
  function visit(node: Node): boolean {
    if (ts.isFunctionLike(node)) {
      const body = 'body' in node ? node.body : undefined;
      return isImmediatelyInvoked(node) && body ? visit(body) : false;
    }
    if (
      ts.isIfStatement(node) ||
      ts.isConditionalExpression(node) ||
      ts.isTryStatement(node) ||
      ts.isTypeOfExpression(node) ||
      (ts.isBinaryExpression(node) &&
        [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind))
    )
      return false;
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      browserGlobals.has(node.expression.text) &&
      isUnshadowedGlobal(node.expression, node.expression.text, checker)
    )
      return true;
    return ts.forEachChild(node, visit) ?? false;
  }
  return sourceFile.statements.some(visit);
}

// Browser code and test files talk to their own servers; a missing timeout there is not a server
// hazard.
function isClientFile(sourceFile: SourceFile, checker: CheckerAdapter): boolean {
  const known = clientFiles.get(sourceFile);
  if (known !== undefined) return known;
  const fileName = sourceFile.fileName.replaceAll('\\', '/');
  const isClient =
    clientExtensions.test(fileName) ||
    testFile.test(fileName) ||
    clientOnlyDirectory.test(fileName) ||
    hasUseClientDirective(sourceFile) ||
    importsClientModule(sourceFile) ||
    readsBrowserGlobalOnLoad(sourceFile, checker);
  clientFiles.set(sourceFile, isClient);
  return isClient;
}

// The global fetch (lib.dom, undici or an ambient declaration), not a function the project named `fetch`.
function isGlobalFetch(callee: Identifier, context: RuleContext): boolean {
  return isUnshadowedGlobal(callee, 'fetch', context.checker);
}

function startsRootRelative(text: string): boolean {
  return text.startsWith('/') && !text.startsWith('//');
}

function constInitializer(identifier: Identifier, checker: CheckerAdapter): Expression | undefined {
  const declaration = checker.getSymbolAtLocation(identifier)?.declarations?.[0];
  if (
    declaration &&
    ts.isVariableDeclaration(declaration) &&
    declaration.parent.flags & ts.NodeFlags.Const &&
    declaration.initializer
  )
    return unwrapExpression(declaration.initializer);
}

// Node's fetch rejects a URL without an origin, so `fetch('/api/x')` only ever runs in a browser.
function isRootRelativeUrl(argument: Expression, checker: CheckerAdapter): boolean {
  let url: Expression | undefined = unwrapExpression(argument);
  if (ts.isIdentifier(url)) url = constInitializer(url, checker);
  if (!url) return false;
  if (ts.isConditionalExpression(url)) {
    return isRootRelativeUrl(url.whenTrue, checker) && isRootRelativeUrl(url.whenFalse, checker);
  }
  if (ts.isStringLiteral(url) || ts.isNoSubstitutionTemplateLiteral(url)) return startsRootRelative(url.text);
  return ts.isTemplateExpression(url) && startsRootRelative(url.head.text);
}

// `import axios from 'axios'`, `const axios = require('axios')` or an alias of either, for projects
// whose axios types do not resolve.
function importsDefaultAxios(receiver: Identifier, checker: CheckerAdapter): boolean {
  const binding = resolveImportedBinding(receiver, checker);
  return binding?.module === 'axios' && (binding.exported === 'default' || binding.exported === '*');
}

function isDefaultAxios(receiver: Identifier, context: RuleContext): boolean {
  if (context.isPackageType(receiver, ['axios'], ['AxiosStatic'])) return true;
  const unresolved = context.checker.getTypeAtLocation(receiver).flags & ts.TypeFlags.Any;
  return !!unresolved && importsDefaultAxios(receiver, context.checker);
}

// `axios.defaults.timeout = …` or `axios.defaults['timeout'] = …` on the default instance.
function isDefaultTimeoutTarget(target: Expression, context: RuleContext): boolean {
  const timeout = unwrapExpression(target);
  if (!(ts.isPropertyAccessExpression(timeout) || ts.isElementAccessExpression(timeout))) return false;
  const defaults = unwrapExpression(timeout.expression);
  if (!(ts.isPropertyAccessExpression(defaults) || ts.isElementAccessExpression(defaults))) return false;
  const receiver = unwrapExpression(defaults.expression);
  return (
    staticMemberName(timeout) === 'timeout' &&
    staticMemberName(defaults) === 'defaults' &&
    ts.isIdentifier(receiver) &&
    isDefaultAxios(receiver, context)
  );
}

// A standalone `??=` leaves the initial 0 intact. An adjacent, unconditional nullish write makes it effective.
function setsAxiosDefaultAfterNullishWrite(sourceFile: SourceFile, context: RuleContext): boolean {
  return sourceFile.statements.some((statement, index, statements) => {
    if (!ts.isExpressionStatement(statement)) return false;
    const assignment = unwrapExpression(statement.expression);
    if (
      !ts.isBinaryExpression(assignment) ||
      assignment.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionEqualsToken
    )
      return false;
    const previous = statements[index - 1];
    if (!previous || !ts.isExpressionStatement(previous)) return false;
    const initial = unwrapExpression(previous.expression);
    if (!ts.isBinaryExpression(initial) || initial.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return false;
    const value = unwrapExpression(initial.right);
    const nullish =
      value.kind === ts.SyntaxKind.NullKeyword ||
      ts.isVoidExpression(value) ||
      isUnshadowedGlobal(value, 'undefined', context.checker);
    return (
      nullish &&
      isDefaultTimeoutTarget(initial.left, context) &&
      isDefaultTimeoutTarget(assignment.left, context) &&
      !staticFalsy(assignment.right, context.checker)
    );
  });
}

// A file that sets a default timeout on the axios instance, anywhere, limits every call through it.
// A timeout of 0 means none in axios.
function setsAxiosDefaultTimeout(sourceFile: SourceFile, context: RuleContext): boolean {
  const known = defaultTimeoutFiles.get(sourceFile);
  if (known !== undefined) return known;
  // `??=` does not replace Axios's initial timeout of 0.
  const assignments = [ts.SyntaxKind.EqualsToken, ts.SyntaxKind.BarBarEqualsToken];
  let found = false;
  (function visit(node: Node): void {
    if (found) return;
    found =
      ts.isBinaryExpression(node) &&
      assignments.includes(node.operatorToken.kind) &&
      isDefaultTimeoutTarget(node.left, context) &&
      !staticFalsy(node.right, context.checker);
    if (!found) ts.forEachChild(node, visit);
  })(sourceFile);
  found ||= setsAxiosDefaultAfterNullishWrite(sourceFile, context);
  defaultTimeoutFiles.set(sourceFile, found);
  return found;
}

function isRequestObject(argument: Expression, context: RuleContext): boolean {
  return context.checker.getTypeAtLocation(argument).getSymbol()?.name === 'Request';
}

// True when the options literal is known to lack every limit key: a later spread of anything but a
// literal, or a dynamic computed key, could supply one.
function literalLacksLimit(literal: ObjectLiteralExpression, limitKeys: readonly string[]): boolean {
  return limitKeys.every((key) => effectiveProperty(literal, key) === undefined);
}

function mayInheritFetchSignal(literal: ObjectLiteralExpression): boolean {
  return (
    effectiveProperty(literal, 'signal') === undefined &&
    literal.properties.some(
      (property) =>
        ts.isPropertyAssignment(property) &&
        !ts.isComputedPropertyName(property.name) &&
        staticPropertyName(property.name) === '__proto__' &&
        unwrapExpression(property.initializer).kind !== ts.SyntaxKind.NullKeyword,
    )
  );
}

// A const options object, unless the file may write or delete a limit property.
function unchangedOptionsLiteral(
  identifier: Identifier,
  limitKeys: readonly string[],
  checker: CheckerAdapter,
): ObjectLiteralExpression | undefined {
  const literal = constInitializer(identifier, checker);
  if (!literal || !ts.isObjectLiteralExpression(literal)) return;
  if (literal.getSourceFile() !== identifier.getSourceFile()) return;
  const name = identifier.text.replaceAll('$', '\\$');
  const keys = limitKeys.join('|');
  const mutation = new RegExp(
    `\\b${name}\\s*(?:\\[|\\.\\s*(?:${keys})\\s*(?:[?]{2}|[|]{2}|&&)?=)|Object\\.assign\\(\\s*${name}\\b|` +
      `\\bdelete\\s+${name}\\s*\\??\\.\\s*(?:${keys})(?![\\w$])`,
  );
  if (!mutation.test(identifier.getSourceFile().text)) return literal;
}

function hasBrowserOnlyOption(literal: ObjectLiteralExpression): boolean {
  return literal.properties.some((property) => {
    const key = staticPropertyName(property.name);
    return key !== undefined && browserOnlyFetchOptions.has(key);
  });
}

// The array element a call belongs to, looking through `.catch()` / `.then()` chains and `await`.
function raceElement(call: CallExpression): Node {
  let element: Node = call;
  while (
    ts.isParenthesizedExpression(element.parent) ||
    ts.isAwaitExpression(element.parent) ||
    (ts.isPropertyAccessExpression(element.parent) && element.parent.expression === element) ||
    (ts.isCallExpression(element.parent) && element.parent.expression === element)
  )
    element = element.parent;
  return element;
}

function hasTimerDeadline(expression: Expression, checker?: CheckerAdapter): boolean {
  if (timerDeadline.test(expression.getText())) return true;
  if (!checker) return false;
  const unwrapped = unwrapExpression(expression);
  if (!ts.isIdentifier(unwrapped)) return false;
  const initializer = constInitializer(unwrapped, checker);
  return Boolean(initializer && timerDeadline.test(initializer.getText()));
}

// `Promise.race([fetch(url), delay])` stops waiting on its own deadline.
function isRacedAgainstTimer(call: CallExpression, checker?: CheckerAdapter): boolean {
  const element = raceElement(call);
  const list = element.parent;
  const race = list.parent;
  if (
    !ts.isArrayLiteralExpression(list) ||
    !ts.isCallExpression(race) ||
    !ts.isPropertyAccessExpression(race.expression)
  )
    return false;
  const { expression, name } = race.expression;
  if (!ts.isIdentifier(expression) || expression.text !== 'Promise' || name.text !== 'race') return false;
  return list.elements.some((sibling) => sibling !== element && hasTimerDeadline(sibling, checker));
}

function firstUrlText(call: CallExpression): string | undefined {
  const url = call.arguments[0] && unwrapExpression(call.arguments[0]);
  if (!url) return;
  if (ts.isStringLiteral(url) || ts.isNoSubstitutionTemplateLiteral(url)) return url.text;
  if (ts.isTemplateExpression(url)) return url.head.text;
}

function contextualReason(call: CallExpression, { raced, browserOptions }: TimeoutEvidence): string | undefined {
  const fileName = rootRelativePath(call.getSourceFile().fileName);
  if (toolingPath.test(fileName)) {
    return 'Runs in a script or release tool rather than a request path; assess only if it shares a process with request handling.';
  }
  if (sdkPath.test(fileName)) {
    return 'Client SDK code that usually runs in the browser; assess only if it is also used from a server.';
  }
  if (raced) {
    return 'The surrounding Promise.race stops the caller waiting, but the request itself is not aborted and keeps its socket until the upstream answers.';
  }
  if (browserOptions) {
    return 'The fetch options (mode or credentials) suggest browser code, though Node accepts them; assess only if this also runs on a server.';
  }
  if (loopbackUrl.test(firstUrlText(call) ?? '')) {
    return 'Calls a service on this machine (loopback address); assess only if that service can hang.';
  }
}

function hasEnclosingAbortTimeout(call: CallExpression): boolean {
  const owner = ts.findAncestor(call, ts.isFunctionLike);
  if (!owner || !('body' in owner) || !owner.body) return false;
  let hasController = false;
  let hasTimer = false;
  (function visit(node: Node): void {
    if (hasController && hasTimer) return;
    if (ts.isFunctionLike(node) && node !== owner) return;
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'AbortController') {
      hasController = true;
    }
    if (
      ts.isCallExpression(node) &&
      ((ts.isIdentifier(node.expression) && node.expression.text === 'setTimeout') ||
        (ts.isPropertyAccessExpression(node.expression) &&
          ts.isIdentifier(node.expression.expression) &&
          node.expression.expression.text === 'AbortSignal' &&
          node.expression.name.text === 'timeout'))
    ) {
      hasTimer = true;
    }
    ts.forEachChild(node, visit);
  })(owner.body);
  return hasController && hasTimer;
}

function check(node: CallExpression, context: PerformanceRuleContext): void {
  const target = describeCall(
    node,
    (receiver) => receiver.text === 'axios' || importsDefaultAxios(receiver, context.checker),
  );
  if (!target) return;
  const sourceFile = node.getSourceFile();
  if (node.arguments.length === 0 || node.arguments.some(ts.isSpreadElement)) return;
  if (isClientFile(sourceFile, context.checker)) return;
  const runtime = classifyExecutionContext(sourceFile, context.program).runtime;
  if (target.library === 'fetch' && runtime === 'browser') return;
  const evidence: TimeoutEvidence = { raced: false, browserOptions: false };
  if (target.library === 'fetch') {
    if (!isGlobalFetch(target.receiver, context) || isRequestObject(node.arguments[0], context)) return;
    if (isRootRelativeUrl(node.arguments[0], context.checker)) return;
    if (hasEnclosingAbortTimeout(node)) return;
    evidence.raced = isRacedAgainstTimer(node, context.checker);
  } else if (!isDefaultAxios(target.receiver, context) || setsAxiosDefaultTimeout(sourceFile, context)) {
    return;
  }
  const options = node.arguments[target.optionsIndex];
  if (options) {
    let literal: Expression | undefined = unwrapExpression(options);
    if (ts.isIdentifier(literal)) literal = unchangedOptionsLiteral(literal, target.limitKeys, context.checker);
    if (
      !literal ||
      !ts.isObjectLiteralExpression(literal) ||
      !target.limitKeys.every((key) => isEffectivelySet(literal, key, context.checker) === false) ||
      (target.library === 'fetch' && mayInheritFetchSignal(literal))
    ) {
      return;
    }
    evidence.browserOptions = target.library === 'fetch' && hasBrowserOnlyOption(literal);
  }
  context.report(node, rule, message(target), contextualReason(node, evidence));
}

function isAwsSdkClient(node: Node, context: PerformanceRuleContext): boolean {
  const declaration = context.checker.getResolvedSignature(node)?.declaration;
  const filename = declaration?.getSourceFile().fileName.replaceAll('\\', '/');
  return !!filename && filename.includes('/node_modules/@aws-sdk/client-');
}

function isPrivateMember(member: PropertyDeclaration): boolean {
  return (
    ts.isPrivateIdentifier(member.name) ||
    !!member.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.PrivateKeyword)
  );
}

// Every use of the private field `this.<name>` within its class.
function privateFieldUses(classNode: ClassLikeDeclaration, name: string): PropertyAccessExpression[] | undefined {
  const member = classNode.members.find(
    (candidate): candidate is PropertyDeclaration =>
      ts.isPropertyDeclaration(candidate) && candidate.name.getText() === name,
  );
  if (!member || !isPrivateMember(member)) return;
  const uses: PropertyAccessExpression[] = [];
  (function visit(node: Node): void {
    if (
      ts.isPropertyAccessExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ThisKeyword &&
      node.name.getText() === name
    )
      uses.push(node);
    ts.forEachChild(node, visit);
  })(classNode);
  return uses;
}

// Every use of a non-exported const in its file.
function constUses(declaration: VariableDeclaration, checker: CheckerAdapter): Identifier[] | undefined {
  const statement = declaration.parent.parent;
  if (!(declaration.parent.flags & ts.NodeFlags.Const) || !ts.isIdentifier(declaration.name)) return;
  if (
    ts.isVariableStatement(statement) &&
    statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
  )
    return;
  const name = declaration.name.text;
  const uses: Identifier[] = [];
  (function visit(node: Node): void {
    if (ts.isIdentifier(node) && node.text === name && node !== declaration.name) {
      const target = checker.getSymbolAtLocation(node)?.declarations?.[0];
      if (target?.pos === declaration.pos && target.getSourceFile() === declaration.getSourceFile()) uses.push(node);
    }
    ts.forEachChild(node, visit);
  })(declaration.getSourceFile());
  return uses;
}

// The uses of the variable or private field that holds this client, when every one of them is
// visible here.
function clientUses(node: Node, checker: CheckerAdapter): ClientUse[] | undefined {
  let expression = node;
  while (ts.isParenthesizedExpression(expression.parent)) expression = expression.parent;
  const holder = expression.parent;
  if (ts.isVariableDeclaration(holder) && holder.initializer === expression) return constUses(holder, checker);
  const classNode = ts.findAncestor(holder, ts.isClassLike);
  if (!classNode) return;
  if (ts.isPropertyDeclaration(holder) && holder.initializer === expression) {
    return privateFieldUses(classNode, holder.name.getText());
  }
  if (
    ts.isBinaryExpression(holder) &&
    holder.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    holder.right === expression &&
    ts.isPropertyAccessExpression(holder.left) &&
    holder.left.expression.kind === ts.SyntaxKind.ThisKeyword
  ) {
    return privateFieldUses(classNode, holder.left.name.getText())?.filter((use) => use !== holder.left);
  }
}

// `client.send(command, { abortSignal })` sets its own deadline.
function isLimitedSend(use: ClientUse): boolean {
  const access = use.parent;
  if (!ts.isPropertyAccessExpression(access) || access.expression !== use || access.name.text !== 'send') return false;
  const call = access.parent;
  if (!ts.isCallExpression(call) || call.expression !== access) return false;
  const options = call.arguments[1] && unwrapExpression(call.arguments[1]);
  return (
    !!options &&
    ts.isObjectLiteralExpression(options) &&
    options.properties.some((property) => staticPropertyName(property.name) === 'abortSignal')
  );
}

// Uses that make no request: a presence check, or presigning a URL locally.
function isOfflineUse(use: ClientUse): boolean {
  const parent = use.parent;
  if (ts.isPrefixUnaryExpression(parent) && parent.operator === ts.SyntaxKind.ExclamationToken) return true;
  if (ts.isIfStatement(parent) && parent.expression === use) return true;
  return (
    ts.isCallExpression(parent) &&
    parent.arguments[0] === use &&
    ts.isIdentifier(parent.expression) &&
    parent.expression.text === 'getSignedUrl'
  );
}

function everySendHasDeadline(node: Node, checker: CheckerAdapter): boolean {
  const uses = clientUses(node, checker);
  if (!uses) return false;
  const sends = uses.filter(isLimitedSend);
  return sends.length > 0 && uses.every((use) => sends.includes(use) || isOfflineUse(use));
}

// AWS SDK v3 clients default to no request or connection timeout, so a hung endpoint holds the
// caller.
function checkAwsClient(node: NewExpression, context: PerformanceRuleContext): void {
  const callee = node.expression;
  const name = ts.isIdentifier(callee) ? callee : ts.isPropertyAccessExpression(callee) ? callee.name : undefined;
  if (!name?.text.endsWith('Client') || isClientFile(node.getSourceFile(), context.checker)) return;
  const [config] = node.arguments ?? [];
  if (config) {
    const literal = unwrapExpression(config);
    if (!ts.isObjectLiteralExpression(literal) || !literalLacksLimit(literal, ['requestHandler'])) return;
  }
  if (!isAwsSdkClient(node, context) || everySendHasDeadline(node, context.checker)) return;
  context.report(
    node,
    rule,
    `\`new ${name.text}()\` has no \`requestHandler\` timeouts, and AWS SDK v3 waits indefinitely by default, so a slow or hung endpoint holds every request that calls it and can exhaust the server's sockets. ` +
      'Pass `requestHandler: { requestTimeout: 30_000, connectionTimeout: 5_000 }` (pick limits that fit the largest expected transfer).',
  );
}

function message(target: HttpCallDescription): string {
  if (target.library === 'fetch') {
    return (
      '`fetch()` has no overall timeout (Node waits up to 5 minutes for response headers and again between body chunks, the undici defaults), ' +
      'so a slow or hung upstream holds this request (and its socket) for that long, and a few stuck upstream calls can exhaust the server. Pass `signal: AbortSignal.timeout(10_000)` ' +
      '(pick a limit that fits this API) and handle the resulting `TimeoutError`. Skip it only for streams that are meant to stay open.'
    );
  }
  return (
    '`axios` call has no timeout (axios waits forever by default), so a slow or hung upstream holds this request ' +
    '(and its socket) indefinitely, and a few stuck calls can exhaust the server. Pass `timeout: 10_000` ' +
    '(pick a limit that fits this API) or set it once with `axios.create({ timeout })`. Skip it only for long-lived streams.'
  );
}

export { check, checkAwsClient, describeCall, isDefaultAxios, isGlobalFetch, unwrapExpression as skipParentheses };
