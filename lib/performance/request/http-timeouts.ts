import { ts } from '../engine/compiler.js';
import { rootRelativePath } from './node-fs-context.js';
import { classifyExecutionContext, hasUseClientDirective } from '../../shared/analysis/execution-context.js';
import {
  effectiveProperty,
  forEachExecutedNode,
  isEffectivelySet,
  isUnshadowedGlobal,
  resolveImportedBinding,
  staticFalsy,
  staticMemberName,
  staticPropertyName,
  unwrapExpression,
} from '../../shared/analysis/ast-semantics.js';
import type {
  Block,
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
  Statement,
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
type AxiosTimeoutState = 'limited' | 'nullish' | 'falsy' | 'unknown';
type DefaultsIdentity = 'original' | 'replaced' | 'maybe';

interface AxiosDefaultsState {
  timeout: AxiosTimeoutState;
  identity: DefaultsIdentity;
}

interface AxiosTimeoutScope {
  before: Map<Statement, AxiosDefaultsState>;
  initializerLimits: Map<VariableDeclaration, boolean>;
  stableOnLoad: boolean;
  identity: DefaultsIdentity;
}

const defaultTimeoutScopes = new WeakMap<Block | SourceFile, AxiosTimeoutScope>();
const conciseBodyMutations = new WeakMap<Expression, boolean>();
type AxiosCallMutation = 'none' | 'timeout' | 'defaults' | 'limited';
const localHelperMutations = new WeakMap<Block | Expression, AxiosCallMutation>();
const reassignedBindings = new WeakMap<SourceFile, WeakSet<Node>>();
const defaultsBindings = new WeakMap<Node, DefaultsIdentity>();
const maxFetchPrototypeDepth = 8;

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

function isAxiosDefaultsMember(value: Expression, checker: CheckerAdapter): boolean {
  if (!ts.isPropertyAccessExpression(value) && !ts.isElementAccessExpression(value)) return false;
  const receiver = unwrapExpression(value.expression);
  return staticMemberName(value) === 'defaults' && ts.isIdentifier(receiver) && importsDefaultAxios(receiver, checker);
}

function isAxiosDefaults(value: Expression, checker: CheckerAdapter): boolean {
  if (!ts.isIdentifier(value)) return isAxiosDefaultsMember(value, checker);
  const initializer = constInitializer(value, checker);
  if (initializer) return isAxiosDefaultsMember(initializer, checker);
  const binding = checker.getSymbolAtLocation(value)?.declarations?.[0];
  if (
    !binding ||
    !ts.isBindingElement(binding) ||
    binding.initializer ||
    binding.dotDotDotToken ||
    !ts.isIdentifier(binding.name) ||
    !ts.isObjectBindingPattern(binding.parent) ||
    staticPropertyName(binding.propertyName ?? binding.name) !== 'defaults'
  )
    return false;

  const declaration = binding.parent.parent;
  if (!ts.isVariableDeclaration(declaration) || !(declaration.parent.flags & ts.NodeFlags.Const)) return false;
  const receiver = unwrapExpression(declaration.initializer);
  return !!receiver && ts.isIdentifier(receiver) && importsDefaultAxios(receiver, checker);
}

function isAxiosTimeoutMutationTarget(target: Expression, checker: CheckerAdapter): boolean {
  const value = unwrapExpression(target);
  if (isAxiosDefaultsMember(value, checker)) return true;
  if (!ts.isPropertyAccessExpression(value) && !ts.isElementAccessExpression(value)) return false;
  const key = staticMemberName(value);
  return (key === 'timeout' || key === undefined) && isAxiosDefaults(unwrapExpression(value.expression), checker);
}

function axiosTimeoutValue(expression: Expression, checker: CheckerAdapter): AxiosTimeoutState {
  let value = unwrapExpression(expression);
  if (ts.isIdentifier(value)) {
    const initializer = constInitializer(value, checker);
    if (initializer?.getSourceFile() === value.getSourceFile() && initializer.end < value.pos) value = initializer;
  }
  if (
    value.kind === ts.SyntaxKind.NullKeyword ||
    ts.isVoidExpression(value) ||
    isUnshadowedGlobal(value, 'undefined', checker)
  )
    return 'nullish';
  if (staticFalsy(value, checker)) return 'falsy';
  if (ts.isNumericLiteral(value) && Number.isFinite(Number(value.text)) && Number(value.text) > 0) return 'limited';
  return 'unknown';
}

function objectAssignMutation(call: CallExpression, checker: CheckerAdapter): AxiosCallMutation {
  const callee = unwrapExpression(call.expression);
  if (
    !(ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) ||
    staticMemberName(callee) !== 'assign' ||
    !isUnshadowedGlobal(unwrapExpression(callee.expression), 'Object', checker)
  )
    return 'none';

  const [target, ...sources] = call.arguments;
  if (!target || sources.length === 0) return 'none';
  const receiver = unwrapExpression(target);
  const replacesDefaults = ts.isIdentifier(receiver) && importsDefaultAxios(receiver, checker);
  if (!replacesDefaults && !isAxiosDefaults(receiver, checker)) return 'none';

  const key = replacesDefaults ? 'defaults' : 'timeout';
  const mayWrite = sources.some((source) => {
    const value = unwrapExpression(source);
    return !ts.isObjectLiteralExpression(value) || effectiveProperty(value, key) !== undefined;
  });
  if (!mayWrite) return 'none';
  if (replacesDefaults) return 'defaults';
  const source = sources.length === 1 ? unwrapExpression(sources[0]) : undefined;
  if (
    isAxiosDefaultsMember(receiver, checker) &&
    source &&
    ts.isObjectLiteralExpression(source) &&
    source.properties.length === 1
  ) {
    const [property] = source.properties;
    if (
      ts.isPropertyAssignment(property) &&
      staticPropertyName(property.name) === 'timeout' &&
      axiosTimeoutValue(property.initializer, checker) === 'limited'
    )
      return 'limited';
  }
  return 'timeout';
}

function isReassigned(declaration: Node, checker: CheckerAdapter): boolean {
  const source = declaration.getSourceFile();
  let bindings = reassignedBindings.get(source);
  if (!bindings) {
    bindings = new WeakSet<Node>();
    const pending: Node[] = [source];
    for (let node = pending.pop(); node; node = pending.pop()) {
      if (ts.isIdentifier(node) && ts.isAssignmentTarget(node)) {
        const symbol = ts.isShorthandPropertyAssignment(node.parent)
          ? checker.getShorthandAssignmentValueSymbol(node.parent)
          : checker.getSymbolAtLocation(node);
        for (const declaration of symbol?.declarations ?? []) bindings.add(declaration);
      }
      ts.forEachChild(node, (child) => {
        pending.push(child);
      });
    }
    reassignedBindings.set(source, bindings);
  }
  return bindings.has(declaration);
}

function localHelperMutation(call: CallExpression, checker: CheckerAdapter): AxiosCallMutation {
  const callee = unwrapExpression(call.expression);
  if (!ts.isIdentifier(callee)) return 'none';
  const declarations = checker.getSymbolAtLocation(callee)?.declarations;
  if (!declarations || declarations.length !== 1) return 'none';
  const [declaration] = declarations;
  if (declaration.getSourceFile() !== call.getSourceFile()) return 'none';

  const helper = ts.isFunctionDeclaration(declaration)
    ? declaration
    : ts.isVariableDeclaration(declaration) && declaration.parent.flags & ts.NodeFlags.Const
      ? unwrapExpression(declaration.initializer)
      : undefined;
  if (
    !helper ||
    (!ts.isFunctionDeclaration(helper) && !ts.isFunctionExpression(helper) && !ts.isArrowFunction(helper)) ||
    !helper.body ||
    helper.asteriskToken
  )
    return 'none';

  const cached = localHelperMutations.get(helper.body);
  if (cached !== undefined) return cached;
  // Inspect one resolved helper body. Do not follow a chain of helper calls.
  const statement =
    ts.isBlock(helper.body) && helper.body.statements.length === 1 ? helper.body.statements[0] : undefined;
  const write = statement && ts.isExpressionStatement(statement) ? unwrapExpression(statement.expression) : undefined;
  if (
    helper.parameters.length === 0 &&
    write &&
    ts.isBinaryExpression(write) &&
    write.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ts.isPropertyAccessExpression(write.left) &&
    staticMemberName(write.left) === 'timeout' &&
    isAxiosDefaultsMember(unwrapExpression(write.left.expression), checker) &&
    axiosTimeoutValue(write.right, checker) === 'limited' &&
    (!ts.isFunctionDeclaration(helper) || !isReassigned(helper, checker))
  ) {
    localHelperMutations.set(helper.body, 'limited');
    return 'limited';
  }
  const result = axiosTimeoutAfterNode(helper.body, { timeout: 'unknown', identity: 'original' }, checker, false);
  let mutation: AxiosCallMutation = 'none';
  if (result.identity !== 'original') mutation = 'defaults';
  else if (result.mutates) mutation = 'timeout';
  localHelperMutations.set(helper.body, mutation);
  return mutation;
}

function isPrimitiveConsoleLog(call: CallExpression, checker: CheckerAdapter): boolean {
  const callee = unwrapExpression(call.expression);
  return (
    ts.isPropertyAccessExpression(callee) &&
    callee.name.text === 'log' &&
    isUnshadowedGlobal(unwrapExpression(callee.expression), 'console', checker) &&
    call.arguments.every((argument) => ts.isStringLiteralLike(unwrapExpression(argument)))
  );
}

function axiosTimeoutAfterNode(
  body: Statement | Expression | VariableDeclaration,
  previous: AxiosDefaultsState,
  checker: CheckerAdapter,
  inspectLocalHelpers = true,
): { timeout: AxiosTimeoutState; identity: DefaultsIdentity; mutates: boolean; calls: boolean } {
  const direct = ts.isExpressionStatement(body) ? unwrapExpression(body.expression) : undefined;
  let timeout = previous.timeout;
  let identity = previous.identity;
  let mutates = false;
  let calls = false;
  forEachExecutedNode(body, (node) => {
    if (ts.isCallExpression(node)) {
      const assignment = objectAssignMutation(node, checker);
      const mutation = assignment === 'none' && inspectLocalHelpers ? localHelperMutation(node, checker) : assignment;
      const definitelySetsTimeout =
        mutation === 'limited' &&
        node === direct &&
        !node.questionDotToken &&
        (assignment === 'limited' || node.arguments.length === 0);
      calls ||= !definitelySetsTimeout && !isPrimitiveConsoleLog(node, checker);
      if (mutation !== 'none') {
        if (mutation === 'defaults') identity = 'maybe';
        if (definitelySetsTimeout) {
          if (identity === 'original') timeout = 'limited';
        } else if (assignment !== 'defaults') {
          timeout = 'unknown';
        }
        mutates = true;
      }
    } else if (ts.isNewExpression(node)) {
      calls = true;
    }
    if (
      (ts.isDeleteExpression(node) ||
        ts.isPostfixUnaryExpression(node) ||
        (ts.isPrefixUnaryExpression(node) &&
          (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken))) &&
      isAxiosTimeoutMutationTarget(ts.isDeleteExpression(node) ? node.expression : node.operand, checker)
    ) {
      const target = ts.isDeleteExpression(node) ? node.expression : node.operand;
      if (isAxiosDefaultsMember(unwrapExpression(target), checker)) {
        identity = node === direct && ts.isDeleteExpression(node) ? 'replaced' : 'maybe';
      } else {
        timeout = 'unknown';
      }
      mutates = true;
    }
    if (
      !ts.isBinaryExpression(node) ||
      node.operatorToken.kind < ts.SyntaxKind.FirstAssignment ||
      node.operatorToken.kind > ts.SyntaxKind.LastAssignment ||
      !isAxiosTimeoutMutationTarget(node.left, checker)
    )
      return;

    mutates = true;
    const target = unwrapExpression(node.left);
    if (isAxiosDefaultsMember(target, checker)) {
      // The exported property is a copy; bound Axios methods still use the original object.
      identity = 'maybe';
      if (node === direct && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const replacement = unwrapExpression(node.right);
        if (ts.isObjectLiteralExpression(replacement)) identity = 'replaced';
        else if (ts.isIdentifier(replacement)) {
          const binding = checker.getSymbolAtLocation(replacement)?.declarations?.[0];
          if (binding) identity = defaultsBindings.get(binding) ?? 'maybe';
        }
      }
      return;
    }
    if (
      node !== direct ||
      (!ts.isPropertyAccessExpression(target) && !ts.isElementAccessExpression(target)) ||
      staticMemberName(target) !== 'timeout'
    ) {
      timeout = 'unknown';
      return;
    }

    const receiver = unwrapExpression(target.expression);
    let targetIdentity = identity;
    if (ts.isIdentifier(receiver)) {
      const binding = checker.getSymbolAtLocation(receiver)?.declarations?.[0];
      targetIdentity = (binding && defaultsBindings.get(binding)) ?? (identity === 'original' ? 'original' : 'maybe');
    }
    if (targetIdentity === 'replaced') return;

    const value = axiosTimeoutValue(node.right, checker);
    if (targetIdentity === 'maybe') {
      // The write could hit the live defaults or the copied public property.
      if (node.operatorToken.kind !== ts.SyntaxKind.EqualsToken || value !== 'limited') timeout = 'unknown';
      return;
    }
    switch (node.operatorToken.kind) {
      case ts.SyntaxKind.EqualsToken:
        timeout = value;
        break;
      case ts.SyntaxKind.BarBarEqualsToken:
        if (timeout === 'nullish' || timeout === 'falsy') timeout = value;
        break;
      case ts.SyntaxKind.QuestionQuestionEqualsToken:
        if (timeout === 'nullish') timeout = value;
        break;
      default:
        timeout = 'unknown';
    }
  });
  return { timeout, identity, mutates, calls };
}

function containingStatement(node: Node): { statement: Statement; scope: Block | SourceFile } | undefined {
  for (let ancestor = node; ancestor.parent; ancestor = ancestor.parent) {
    const scope = ancestor.parent;
    if (ts.isStatement(ancestor) && (ts.isBlock(scope) || ts.isSourceFile(scope)))
      return { statement: ancestor, scope };
  }
}

function moduleDefaultsForHandler(handler: Node, checker: CheckerAdapter): AxiosDefaultsState | undefined {
  const enclosing = containingStatement(handler);
  if (!enclosing || !ts.isSourceFile(enclosing.scope)) return;
  const { scope, statement } = enclosing;
  if (handler !== statement) {
    if (!ts.isArrowFunction(handler) && !ts.isFunctionExpression(handler)) return;
    let initializer: Node = handler;
    while (unwrapExpression(initializer.parent) === handler) initializer = initializer.parent;
    const declaration = initializer.parent;
    const directlyExported =
      ts.isExportAssignment(statement) && !statement.isExportEquals && statement.expression === initializer;
    const constantHandler =
      ts.isVariableDeclaration(declaration) &&
      declaration.initializer === initializer &&
      ts.isVariableDeclarationList(declaration.parent) &&
      Boolean(declaration.parent.flags & ts.NodeFlags.Const) &&
      declaration.parent.parent === statement;
    if (!directlyExported && !constantHandler) return;
  } else if (!ts.isFunctionDeclaration(handler)) {
    return;
  }

  const module = axiosTimeoutScope(scope, checker);
  const before = module.before.get(statement);
  // A handler may also be called while the module is still loading.
  const identity = before?.identity === module.identity ? module.identity : 'maybe';
  return { timeout: before?.timeout === 'limited' && module.stableOnLoad ? 'limited' : 'unknown', identity };
}

function recordDefaultsBinding(
  declaration: VariableDeclaration,
  identity: DefaultsIdentity,
  checker: CheckerAdapter,
): void {
  const initializer = unwrapExpression(declaration.initializer);
  if (!initializer || !(declaration.parent.flags & ts.NodeFlags.Const)) return;
  if (ts.isIdentifier(declaration.name) && isAxiosDefaultsMember(initializer, checker)) {
    defaultsBindings.set(declaration, identity);
  } else if (
    ts.isObjectBindingPattern(declaration.name) &&
    declaration.name.elements.length === 1 &&
    ts.isIdentifier(initializer) &&
    importsDefaultAxios(initializer, checker)
  ) {
    for (const binding of declaration.name.elements) {
      if (
        ts.isIdentifier(binding.name) &&
        !binding.initializer &&
        !binding.dotDotDotToken &&
        staticPropertyName(binding.propertyName ?? binding.name) === 'defaults'
      )
        defaultsBindings.set(binding, identity);
    }
  }
}

function axiosTimeoutScope(scope: Block | SourceFile, checker: CheckerAdapter): AxiosTimeoutScope {
  const cached = defaultTimeoutScopes.get(scope);
  if (cached) return cached;

  let state: AxiosDefaultsState = { timeout: 'unknown', identity: 'original' };
  if (ts.isSourceFile(scope)) {
    state = { timeout: 'falsy', identity: 'original' };
  } else if (ts.isFunctionLike(scope.parent)) {
    state = moduleDefaultsForHandler(scope.parent, checker) ?? state;
  } else {
    const outer = containingStatement(scope);
    if (outer) state = axiosTimeoutScope(outer.scope, checker).before.get(outer.statement) ?? state;
  }

  const before = new Map<Statement, AxiosDefaultsState>();
  const initializerLimits = new Map<VariableDeclaration, boolean>();
  let calledWithoutLimit = false;
  for (const statement of scope.statements) {
    if (ts.isFunctionDeclaration(statement)) {
      before.set(statement, state);
      continue;
    }
    if (ts.isVariableStatement(statement) && statement.declarationList.declarations.length > 1) {
      before.set(statement, state);
      for (const declaration of statement.declarationList.declarations) {
        const initializer = declaration.initializer;
        if (!initializer) continue;
        recordDefaultsBinding(declaration, state.identity, checker);
        const next = axiosTimeoutAfterNode(
          ts.isIdentifier(declaration.name) ? initializer : declaration,
          state,
          checker,
        );
        initializerLimits.set(declaration, state.timeout === 'limited' && !next.mutates);
        if (next.calls && (next.mutates || state.timeout !== 'limited')) calledWithoutLimit = true;
        state = next;
      }
      continue;
    }
    if (ts.isVariableStatement(statement) && statement.declarationList.declarations.length === 1)
      recordDefaultsBinding(statement.declarationList.declarations[0], state.identity, checker);
    const next = axiosTimeoutAfterNode(statement, state, checker);
    before.set(
      statement,
      next.mutates && !ts.isBlock(statement) ? { timeout: 'unknown', identity: next.identity } : state,
    );
    if (next.calls && (next.mutates || state.timeout !== 'limited')) calledWithoutLimit = true;
    state = next;
  }
  const evidence = {
    before,
    initializerLimits,
    stableOnLoad: state.timeout === 'limited' && !calledWithoutLimit,
    identity: state.identity,
  };
  defaultTimeoutScopes.set(scope, evidence);
  return evidence;
}

function hasPriorAxiosTimeout(call: CallExpression, receiver: Identifier, checker: CheckerAdapter): boolean {
  if (!importsDefaultAxios(receiver, checker)) return false;
  const enclosing = containingStatement(call);
  if (!enclosing) return false;
  const { scope, statement } = enclosing;
  for (
    let child: Node = call, ancestor = call.parent;
    ancestor !== statement;
    child = ancestor, ancestor = ancestor.parent
  ) {
    if (ts.isArrowFunction(ancestor) && ancestor.body === child && !ts.isBlock(ancestor.body)) {
      const defaults = moduleDefaultsForHandler(ancestor, checker);
      if (defaults?.timeout !== 'limited') return false;
      // A concise body has no statement boundary to prove whether a write precedes the call.
      let mutates = conciseBodyMutations.get(ancestor.body);
      if (mutates === undefined) {
        mutates = axiosTimeoutAfterNode(ancestor.body, defaults, checker).mutates;
        conciseBodyMutations.set(ancestor.body, mutates);
      }
      return !mutates;
    }
    if (ts.isFunctionLike(ancestor)) return false;
    if (
      ts.isVariableDeclaration(ancestor) &&
      ts.isVariableStatement(statement) &&
      ancestor.parent === statement.declarationList
    ) {
      const limited = axiosTimeoutScope(scope, checker).initializerLimits.get(ancestor);
      if (limited !== undefined) return limited;
    }
  }
  return axiosTimeoutScope(scope, checker).before.get(statement)?.timeout === 'limited';
}

function isRequestObject(argument: Expression, context: RuleContext): boolean {
  return context.checker.getTypeAtLocation(argument).getSymbol()?.name === 'Request';
}

// True when the options literal is known to lack every limit key: a later spread of anything but a
// literal, or a dynamic computed key, could supply one.
function literalLacksLimit(literal: ObjectLiteralExpression, limitKeys: readonly string[]): boolean {
  return limitKeys.every((key) => effectiveProperty(literal, key) === undefined);
}

function mayInheritFetchSignal(literal: ObjectLiteralExpression, checker: CheckerAdapter, depth = 0): boolean {
  if (effectiveProperty(literal, 'signal') !== undefined) return false;
  for (const property of literal.properties) {
    if (
      !ts.isPropertyAssignment(property) ||
      ts.isComputedPropertyName(property.name) ||
      staticPropertyName(property.name) !== '__proto__'
    )
      continue;

    const prototype = unwrapExpression(property.initializer);
    if (prototype.kind === ts.SyntaxKind.NullKeyword) return false;
    if (depth >= maxFetchPrototypeDepth || !ts.isObjectLiteralExpression(prototype)) return true;
    return (
      isEffectivelySet(prototype, 'signal', checker) !== false || mayInheritFetchSignal(prototype, checker, depth + 1)
    );
  }
  return false;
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
  const potentiallyTruthyKeys = limitKeys.filter((key) => {
    const property = effectiveProperty(literal, key);
    return (
      !property ||
      property === 'unknown' ||
      property.parent !== literal ||
      !ts.isPropertyAssignment(property) ||
      !staticFalsy(property.initializer, checker)
    );
  });
  const logicalAndWrite = potentiallyTruthyKeys.length ? `|(?:${potentiallyTruthyKeys.join('|')})\\s*&&=` : '';
  const mutation = new RegExp(
    `\\b${name}\\s*(?:\\[|\\.\\s*(?:(?:${keys})\\s*(?:[?]{2}|[|]{2})?=${logicalAndWrite}))|Object\\.assign\\(\\s*${name}\\b|` +
      `\\bdelete\\s+${name}\\s*\\??\\.\\s*(?:${keys})(?![\\w$])`,
  );
  const propertyDefinition = new RegExp(
    `Object\\s*\\.\\s*defineProperty\\s*\\(\\s*${name}\\s*,\\s*(['"])(?:${keys})\\1`,
  );
  const source = identifier.getSourceFile().text;
  if (!mutation.test(source) && !propertyDefinition.test(source.slice(literal.end, identifier.pos))) return literal;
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
  } else if (
    !isDefaultAxios(target.receiver, context) ||
    hasPriorAxiosTimeout(node, target.receiver, context.checker)
  ) {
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
      (target.library === 'fetch' && mayInheritFetchSignal(literal, context.checker))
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
