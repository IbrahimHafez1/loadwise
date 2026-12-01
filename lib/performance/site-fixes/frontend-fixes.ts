// Auto-fix builders for frontend performance rules.
import {
  requireReview,
  ts,
  ancestor,
  calleeCall,
  freshName,
  replaceNode,
  addOptionsArgument,
  addProperty,
} from './helpers.js';
import { listenerCapture } from '../frontend/effect-cleanup.js';
import type { CallExpression, Expression, ImportSpecifier, Node, SourceFile } from 'typescript';
import type { FixResult, SiteFixInput, TextEdit } from '../../shared/types.js';

const PASSIVE_CAPABLE_EVENTS = new Set(['wheel', 'touchmove', 'touchstart']);

// True when the handler can call preventDefault(), which a passive listener would silently ignore.
function mayPreventDefault(handler: Node): boolean {
  let found = false;
  (function visit(node: Node): void {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      found ||= node.expression.name.text === 'preventDefault';
    }
    ts.forEachChild(node, visit);
  })(handler);
  return found;
}

// Adds `{ passive: true }` to `addEventListener('wheel' | 'touchmove' | 'touchstart',
// inlineHandler)` when the handler visibly never calls preventDefault(); any other handler could
// depend on cancelling the event, so no edit is offered.
function passiveListenerFix({ node }: SiteFixInput): FixResult | undefined {
  if (!node) return;
  const call = calleeCall(node);
  if (!call || call.arguments.length !== 2) return;
  const [eventArg, handler] = call.arguments;
  if (!ts.isStringLiteralLike(eventArg) || !PASSIVE_CAPABLE_EVENTS.has(eventArg.text)) return;
  if (!ts.isArrowFunction(handler) && !ts.isFunctionExpression(handler)) return;
  if (mayPreventDefault(handler)) return;
  return {
    edits: [{ start: handler.end, end: handler.end, text: ', { passive: true }' }],
    note: 'Added `{ passive: true }` so the browser does not block scrolling waiting for preventDefault().',
  };
}

const CHANGE_DETECTION_ENUM = 'ChangeDetectionStrategy';

// A type-only binding cannot be used as a value, and importing the name again would be a duplicate
// declaration.
function bindsEnumTypeOnly(sourceFile: SourceFile): boolean {
  return sourceFile.statements.some(
    (statement) =>
      ts.isImportDeclaration(statement) &&
      statement.importClause?.isTypeOnly &&
      statement.importClause.getText(sourceFile).includes(CHANGE_DETECTION_ENUM),
  );
}

// The edits that make `ChangeDetectionStrategy` available: none when a `@angular/core` import
// already has it, undefined when no named import from `@angular/core` can take it (so the caller
// offers no fix).
function changeDetectionImportEdits(sourceFile: SourceFile): TextEdit[] | undefined {
  const named = sourceFile.statements.flatMap((statement): ImportSpecifier[] => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteralLike(statement.moduleSpecifier)) return [];
    const clause = statement.importClause;
    const bindings = clause?.namedBindings;
    const fromAngularCore = statement.moduleSpecifier.text === '@angular/core' && clause && !clause.isTypeOnly;
    return fromAngularCore && bindings && ts.isNamedImports(bindings) ? [...bindings.elements] : [];
  });
  if (bindsEnumTypeOnly(sourceFile)) return;
  const existing = named.find((element) => (element.propertyName ?? element.name).text === CHANGE_DETECTION_ENUM);
  if (existing) return existing.propertyName || existing.isTypeOnly ? undefined : [];
  const last = named.at(-1);
  return last ? [{ start: last.end, end: last.end, text: `, ${CHANGE_DETECTION_ENUM}` }] : undefined;
}

// Inserts `changeDetection: ChangeDetectionStrategy.OnPush` into the `@Component({ ... })` metadata
// object and imports the enum from `@angular/core`.
function angularOnPushFix({ node }: SiteFixInput): FixResult | undefined {
  if (!node) return;
  const decorator = ancestor(node, ts.isDecorator);
  if (!decorator || !ts.isCallExpression(decorator.expression)) return;
  const metadata = decorator.expression.arguments[0];
  if (!metadata || !ts.isObjectLiteralExpression(metadata)) return;
  const importEdits = changeDetectionImportEdits(metadata.getSourceFile());
  if (!importEdits) return;
  const insertAt = metadata.getStart(metadata.getSourceFile()) + 1;
  const property = ` changeDetection: ${CHANGE_DETECTION_ENUM}.OnPush${metadata.properties.length > 0 ? ',' : ' '}`;
  return {
    edits: [...importEdits, { start: insertAt, end: insertAt, text: property }],
    note: 'Enabled `ChangeDetectionStrategy.OnPush`.',
  };
}

// `.aborted` is deliberately not recognised: the fixer adds a fresh controller, so an existing
// `signal.aborted` check never reflects the abort that cleanup performs.
function isCancellationAwareText(text: string): boolean {
  return /\bAbortError\b/.test(text);
}

function containsThrow(node: Node): boolean {
  let found = false;
  function visit(current: Node): void {
    if (found) return;
    if (ts.isFunctionLike(current)) return;
    if (ts.isThrowStatement(current)) {
      found = true;
      return;
    }
    ts.forEachChild(current, visit);
  }
  if (ts.isFunctionLike(node) && 'body' in node && node.body) visit(node.body);
  else visit(node);
  return found;
}

function isNegatedCancellationCondition(expression: Expression): boolean {
  const unwrapped = ts.skipOuterExpressions(expression);
  if (ts.isPrefixUnaryExpression(unwrapped) && unwrapped.operator === ts.SyntaxKind.ExclamationToken) return true;
  if (!ts.isBinaryExpression(unwrapped)) return false;
  const op = unwrapped.operatorToken.kind;
  return op === ts.SyntaxKind.ExclamationEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken;
}

function isCancellationSafeBody(node: Node, sourceFile: SourceFile): boolean {
  const body =
    ts.isArrowFunction(node) || ts.isFunctionExpression(node) ? node.body : ts.isCatchClause(node) ? node.block : node;
  if (!body) return false;
  if (!isCancellationAwareText(body.getText(sourceFile))) return false;
  if (!containsThrow(body)) return true;
  if (!ts.isBlock(body)) return false;
  for (let index = 0; index < body.statements.length; index++) {
    const statement = body.statements[index];
    if (ts.isIfStatement(statement) && isCancellationAwareText(statement.expression.getText(sourceFile))) {
      const negated = isNegatedCancellationCondition(statement.expression);
      const cancelBranch = negated ? statement.elseStatement : statement.thenStatement;
      if (cancelBranch && containsThrow(cancelBranch)) return false;
      const tailHasThrow = body.statements.slice(index + 1).some(containsThrow);
      if (!negated && tailHasThrow) {
        const returnsOrExits =
          ts.isReturnStatement(statement.thenStatement) ||
          (ts.isBlock(statement.thenStatement) &&
            statement.thenStatement.statements.some((inner) => ts.isReturnStatement(inner)));
        return returnsOrExits;
      }
      if (negated && tailHasThrow) return false;
      return true;
    }
    if (containsThrow(statement)) return false;
  }
  return false;
}

// A safe catch only covers the chain when nothing chained after it can reject on the fulfilled
// `undefined` it produces.
function isTerminalChainCall(chainCall: Node): boolean {
  let current = chainCall;
  while (current.parent && ts.isParenthesizedExpression(current.parent)) current = current.parent;
  return !(ts.isPropertyAccessExpression(current.parent) && current.parent.expression === current);
}

function isNullishArgument(argument: Expression | undefined): boolean {
  if (!argument) return false;
  const unwrapped = ts.skipOuterExpressions(argument);
  return unwrapped.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(unwrapped) && unwrapped.text === 'undefined');
}

function hasCancellationAwareHandler(fetchCall: CallExpression, effectCallback: Node, sourceFile: SourceFile): boolean {
  let current: Node = fetchCall;
  while (current.parent && current.parent !== effectCallback) {
    const parent = current.parent;
    if (ts.isParenthesizedExpression(parent)) {
      current = parent;
      continue;
    }
    if (
      ts.isPropertyAccessExpression(parent) &&
      parent.expression === current &&
      ts.isCallExpression(parent.parent) &&
      parent.parent.expression === parent
    ) {
      const chainCall = parent.parent;
      const method = parent.name.text;
      if (
        method === 'catch' &&
        chainCall.arguments[0] &&
        isCancellationSafeBody(ts.skipOuterExpressions(chainCall.arguments[0]), sourceFile) &&
        isTerminalChainCall(chainCall)
      )
        return true;
      // The rejection callback of `.then(onFulfilled, onRejected)` does not cover a rejection from
      // `onFulfilled` (e.g. an aborted body read), so only `.then(undefined, onRejected)` is safe.
      if (
        method === 'then' &&
        isNullishArgument(chainCall.arguments[0]) &&
        chainCall.arguments[1] &&
        isCancellationSafeBody(ts.skipOuterExpressions(chainCall.arguments[1]), sourceFile) &&
        isTerminalChainCall(chainCall)
      )
        return true;
      current = chainCall;
      continue;
    }
    if (ts.isAwaitExpression(parent)) {
      let child: Node = parent;
      for (
        let ancestorNode: Node | undefined = parent.parent;
        ancestorNode && ancestorNode !== effectCallback;
        child = ancestorNode, ancestorNode = ancestorNode.parent
      ) {
        if (ts.isFunctionLike(ancestorNode)) break;
        if (ts.isTryStatement(ancestorNode) && ancestorNode.tryBlock === child && ancestorNode.catchClause) {
          // An intervening catch may rewrap the error, so the outer catch no longer sees AbortError.
          return isCancellationSafeBody(ancestorNode.catchClause, sourceFile);
        }
      }
    }
    break;
  }
  return false;
}

function reactFetchAbortFix({ node, sourceFile, text }: SiteFixInput): FixResult | undefined {
  if (!node || !sourceFile || text === undefined) return;
  const fetchCall = calleeCall(node);
  if (!fetchCall || fetchCall.arguments.length === 0 || fetchCall.arguments.length > 2) return;
  const effectCall = ts.findAncestor(
    fetchCall,
    (candidate): candidate is CallExpression =>
      ts.isCallExpression(candidate) &&
      ts.isIdentifier(candidate.expression) &&
      candidate.expression.text === 'useEffect',
  );
  const callback = effectCall?.arguments[0];
  if (!callback || !(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) || !ts.isBlock(callback.body))
    return;
  if (
    callback.body.statements.some(ts.isReturnStatement) ||
    /\bAbortController\b/.test(callback.body.getText(sourceFile))
  )
    return;
  const controller = freshName(sourceFile, 'controller');
  if (!controller) return;
  const signal = `signal: ${controller}.signal`;
  const edits: TextEdit[] = [];
  const openBrace = callback.body.getStart(sourceFile) + 1;
  edits.push({ start: openBrace, end: openBrace, text: `\n  const ${controller} = new AbortController();` });
  if (fetchCall.arguments.length === 1) {
    edits.push(addOptionsArgument(fetchCall, signal, text));
  } else {
    const opts = ts.skipOuterExpressions(fetchCall.arguments[1]);
    if (!ts.isObjectLiteralExpression(opts)) return;
    edits.push(addProperty(opts, signal, text));
  }
  const closeBrace = callback.body.end - 1;
  edits.push({ start: closeBrace, end: closeBrace, text: `  return () => ${controller}.abort();\n` });
  const cancellationAware = hasCancellationAwareHandler(fetchCall, callback, sourceFile);
  return {
    edits,
    ...(cancellationAware ? {} : { requiresReview: true }),
    note: cancellationAware
      ? 'Creates an `AbortController`, passes `controller.signal` to `fetch()`, and aborts on unmount.'
      : 'Creates an `AbortController`, passes `controller.signal` to `fetch()`, and aborts on unmount. Aborting rejects with `AbortError`; verify rejection handling so unmount does not trigger unhandled rejections.',
  };
}

function containsReturn(node: Node): boolean {
  if (ts.isFunctionLike(node)) return false;
  return ts.isReturnStatement(node) || (ts.forEachChild(node, (child) => containsReturn(child) || undefined) ?? false);
}

function domListenerCleanupFix({ node, sourceFile }: SiteFixInput): FixResult | undefined {
  if (!node || !sourceFile) return;
  const call = calleeCall(node);
  if (!call || !ts.isPropertyAccessExpression(call.expression) || call.expression.name.text !== 'addEventListener')
    return;
  const [eventArg, handlerArg] = call.arguments;
  const target = call.expression.expression;
  if (
    !eventArg ||
    !ts.isStringLiteralLike(eventArg) ||
    !handlerArg ||
    !ts.isIdentifier(handlerArg) ||
    !ts.isIdentifier(target) ||
    !['window', 'document', 'globalThis'].includes(target.text)
  )
    return;
  const capture = listenerCapture(call.arguments[2]);
  if (capture === undefined) return;
  const effectCall = ts.findAncestor(
    call,
    (candidate): candidate is CallExpression =>
      ts.isCallExpression(candidate) &&
      ts.isIdentifier(candidate.expression) &&
      candidate.expression.text === 'useEffect',
  );
  const callback = effectCall?.arguments[0];
  if (!callback || !(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) || !ts.isBlock(callback.body))
    return;
  if (
    !ts.isExpressionStatement(call.parent) ||
    call.parent.parent !== callback.body ||
    callback.body.statements.some(containsReturn)
  )
    return;
  const receiver = call.expression.expression.getText(sourceFile);
  const closeBrace = callback.body.end - 1;
  return {
    edits: [
      {
        start: closeBrace,
        end: closeBrace,
        text: `  return () => ${receiver}.removeEventListener(${eventArg.getText(sourceFile)}, ${handlerArg.text}${capture ? ', true' : ''});\n`,
      },
    ],
    note: 'Adds a cleanup function that calls `removeEventListener` on unmount.',
  };
}

function angularSubscribeCleanupFix({ node, sourceFile, text }: SiteFixInput): FixResult | undefined {
  if (!node || !sourceFile || text === undefined || !/\btakeUntilDestroyed\b/.test(text)) return;
  const call = calleeCall(node);
  if (!call || !ts.isPropertyAccessExpression(call.expression) || call.expression.name.text !== 'subscribe') return;
  const receiver = call.expression.expression;
  return {
    edits: [replaceNode(receiver, `${receiver.getText(sourceFile)}.pipe(takeUntilDestroyed())`)],
    note: 'Pipes through `takeUntilDestroyed()` so the subscription completes when the component is destroyed.',
  };
}

const SUBPATH_BARREL_PACKAGES = new Set(['lodash', 'lodash-es', 'date-fns']);

function barrelHeavyImportFix({ node, sourceFile }: SiteFixInput): FixResult | undefined {
  if (!node || !sourceFile) return;
  const decl = ancestor(node, ts.isImportDeclaration);
  if (!decl || !ts.isStringLiteral(decl.moduleSpecifier)) return;
  const pkg = decl.moduleSpecifier.text;
  if (!SUBPATH_BARREL_PACKAGES.has(pkg)) return;
  const named = decl.importClause?.namedBindings;
  if (!named || !ts.isNamedImports(named) || named.elements.length !== 1 || decl.importClause?.name) return;
  const [spec] = named.elements;
  if (decl.importClause?.isTypeOnly || spec.isTypeOnly) return;
  const imported = (spec.propertyName ?? spec.name).text;
  const local = spec.name.text;
  const dateFnsSpecifier = imported === local ? local : `${imported} as ${local}`;
  const replacement =
    pkg === 'date-fns'
      ? `import { ${dateFnsSpecifier} } from '${pkg}/${imported}';`
      : `import ${local} from '${pkg}/${imported}';`;
  return {
    edits: [replaceNode(decl, replacement)],
    note: `Rewrites barrel import from \`${pkg}\` to subpath \`${pkg}/${imported}\`.`,
  };
}

export default {
  'dom-unthrottled-scroll-resize': passiveListenerFix,
  'angular-default-change-detection': requireReview(
    'OnPush skips change detection for @Input() objects mutated in place; confirm inputs are immutable or signal/observable-driven.',
    angularOnPushFix,
  ),
  'react-fetch-in-effect-no-abort': reactFetchAbortFix,
  'dom-listener-without-cleanup': domListenerCleanupFix,
  'angular-subscribe-without-cleanup': requireReview(
    'Confirm `takeUntilDestroyed()` is called inside an injection context (constructor or field initializer).',
    angularSubscribeCleanupFix,
  ),
  'frontend-barrel-heavy-import': barrelHeavyImportFix,
};
