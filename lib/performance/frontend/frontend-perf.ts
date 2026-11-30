// Frontend performance rules covering React, Angular and Vue; the DOM and bundle-size rules live in
// frontend-dom-perf.cjs and the shared helpers in frontend-helpers.cjs:
// - react-missing-cleanup
// - react-index-as-key
// - react-fetch-in-effect-no-abort
// - react-inline-object-in-jsx-prop
// - angular-subscribe-without-cleanup
// - angular-default-change-detection
// - vue-watch-missing-cleanup
// - vue-v-for-missing-key
// frontend-render-perf.ts adds react-component-defined-in-component and angular-ngfor-missing-trackby.
// Every rule rests on where a name comes from (its import), never on the name alone.
import { ts } from '../engine/compiler.js';
import { effectCleanup, effectDisposes, mayExit, releases, type EffectCleanup } from './effect-cleanup.js';
import { isTestSource } from '../analysis/review-context.js';
import { declaredInPackage, initializerOf, packageOf, propertyName } from '../schema/ts-helpers.js';
import { checkComponentInComponent, checkNgForTrackBy, isFunctionNode } from './frontend-render-perf.js';
import { checkAddEventListener, checkHeavyBarrelImport, checkLayoutThrashing, isLoop } from './frontend-dom-perf.js';
import {
  ANGULAR_MODULES,
  REACT_MODULES,
  VUE_MODULES,
  calleeName,
  effectCallback,
  importedName,
  isBrowserGlobal,
  isGlobalEventTarget,
  isVueImport,
  walkAll,
  walkSkippingFunctions,
} from './frontend-helpers.js';
import type {
  ArrowFunction,
  CallExpression,
  ClassDeclaration,
  Decorator,
  Expression,
  FunctionExpression,
  JsxAttributeLike,
  JsxOpeningLikeElement,
  JsxTagNameExpression,
  Node,
  NewExpression,
  ObjectLiteralExpression,
  SourceFile,
} from 'typescript';
import type { CheckerAdapter, PerformanceRuleContext } from '../../shared/types.js';

const RXJS_OPERATOR_MODULES = ['rxjs', 'rxjs/operators', '@angular/core/rxjs-interop'];

const DEFINITE_LEAK_CONSTRUCTORS = new Set(['WebSocket', 'EventSource']);
const OBSERVER_CONSTRUCTORS = new Set(['ResizeObserver', 'IntersectionObserver', 'MutationObserver']);
const ENDLESS_RXJS_CREATORS = new Set(['interval', 'fromEvent', 'fromEventPattern']);
const COMPLETING_OPERATORS = new Set([
  'takeUntil',
  'takeUntilDestroyed',
  'take',
  'takeWhile',
  'first',
  'single',
  'elementAt',
]);
const FLATTENING_OPERATORS = new Set([
  'concatAll',
  'concatMap',
  'concatMapTo',
  'exhaust',
  'exhaustAll',
  'exhaustMap',
  'mergeAll',
  'mergeMap',
  'mergeMapTo',
  'switchAll',
  'switchMap',
  'switchMapTo',
]);
const ENDLESS_PACKAGES = ['@ngrx/store', '@angular/forms'];
const COMPLETING_PACKAGES = ['@angular/common'];

const SUBSCRIBE_MAY_COMPLETE_REASON =
  'The source may complete on its own (route params, single-emission or finite observables); dismiss if it does.';
const FETCH_STATIC_DEPS_REASON =
  'With an empty dependency array the request runs once per mount, so only an unmount before the response matters.';
const INDEX_KEY_REASON = 'Index keys are fine for lists that never reorder, insert, or delete items.';
const INLINE_OBJECT_REASON =
  'Matters only when the memoised child re-renders often enough for the extra renders to show.';
const OBSERVER_REASON =
  'An observer attached to an element the component owns is collected with that element; it leaks when attached to document-level targets.';
const ON_PUSH_REASON =
  'OnPush skips checks for @Input objects that are mutated in place, so confirm the inputs are immutable or signal-driven first; zoneless apps do not need it.';

type SubscriptionKind = 'endless' | 'unknown';
type OperatorEffect = 'complete' | 'flatten';
interface AngularTeardown {
  subscriptions: Set<string>;
  notifiers: Set<string>;
  ownedNotifiers: Set<string>;
}

interface Leak {
  label: string;
  release: string;
  reason?: string;
}

// --- RxJS subscriptions
// -------------------------------------------------------------------------------------

// Keep the lifetime effects in pipeline order, including across separate pipe() calls.
function unwrapPipes(
  expression: Expression,
  checker: CheckerAdapter,
  teardown?: AngularTeardown,
): { source: Expression; effects: OperatorEffect[] } {
  const effects: OperatorEffect[] = [];
  let source = ts.skipOuterExpressions(expression);
  while (ts.isCallExpression(source) && ts.isPropertyAccessExpression(source.expression)) {
    const method = source.expression.name.text;
    if (method === 'pipe') effects.unshift(...operatorEffects(source.arguments, checker, teardown));
    else if (method !== 'asObservable') break;
    source = ts.skipOuterExpressions(source.expression.expression);
  }
  return { source, effects };
}

function operatorEffects(
  pipeArguments: readonly Expression[],
  checker: CheckerAdapter,
  teardown?: AngularTeardown,
): OperatorEffect[] {
  const effects: OperatorEffect[] = [];
  for (const argument of pipeArguments) {
    const operator = ts.skipOuterExpressions(argument);
    if (!ts.isCallExpression(operator)) continue;
    const name = importedName(operator.expression, checker, RXJS_OPERATOR_MODULES);
    if (!name) continue;
    if (name === 'takeUntil' && teardown) {
      const notifier = thisField(operator.arguments[0]);
      if (notifier && teardown.ownedNotifiers.has(notifier) && !teardown.notifiers.has(notifier)) continue;
    }
    // RxJS implements a nonpositive takeLast count as an immediately completing stream.
    if (COMPLETING_OPERATORS.has(name) || (name === 'takeLast' && isNonpositiveCount(operator.arguments[0]))) {
      effects.push('complete');
    } else if (FLATTENING_OPERATORS.has(name) && !hasFiniteInnerStream(name, operator, checker)) {
      effects.push('flatten');
    }
  }
  return effects;
}

function hasFiniteInnerStream(name: string, operator: CallExpression, checker: CheckerAdapter): boolean {
  const argument = operator.arguments[0] && ts.skipOuterExpressions(operator.arguments[0]);
  if (!argument) return false;
  if (name.endsWith('MapTo')) return isFiniteRxjsSource(argument, checker);
  if (!name.endsWith('Map') || (!ts.isArrowFunction(argument) && !ts.isFunctionExpression(argument))) {
    return false;
  }
  const returned = returnedExpressions(argument);
  return returned.length > 0 && returned.every((value) => isFiniteRxjsSource(value, checker));
}

function isFiniteRxjsSource(value: Expression, checker: CheckerAdapter): boolean {
  if (ts.isCallExpression(value)) return importedName(value.expression, checker, ['rxjs']) === 'of';
  return importedName(value, checker, ['rxjs']) === 'EMPTY';
}

function isNonpositiveCount(argument: Expression | undefined): boolean {
  if (!argument) return false;
  const count = ts.skipOuterExpressions(argument);
  if (ts.isNumericLiteral(count)) return Number(count.text) === 0;
  return (
    ts.isPrefixUnaryExpression(count) &&
    count.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(count.operand)
  );
}

function isRxjsSubject(source: Expression, checker: CheckerAdapter) {
  const symbol = checker.getTypeAtLocation(source).getSymbol();
  if (!symbol || !symbol.name.endsWith('Subject')) return false;
  return (symbol.declarations ?? []).every((declaration: Node) => packageOf(declaration) === 'rxjs');
}

function isEndlessCreator(callee: Expression, checker: CheckerAdapter): boolean {
  const name = importedName(callee, checker, ['rxjs']);
  return name !== undefined && ENDLESS_RXJS_CREATORS.has(name);
}

// 'completing' sources finish after one response (HttpClient); 'endless' ones keep emitting until
// unsubscribed.
function classifySource(source: Expression, checker: CheckerAdapter): 'completing' | SubscriptionKind {
  if (ts.isCallExpression(source)) {
    if (isEndlessCreator(source.expression, checker)) return 'endless';
    if (declaredInPackage(source.expression, checker, COMPLETING_PACKAGES)) return 'completing';
    if (declaredInPackage(source.expression, checker, ENDLESS_PACKAGES)) return 'endless';
    return 'unknown';
  }
  if (isRxjsSubject(source, checker) || declaredInPackage(source, checker, ENDLESS_PACKAGES)) return 'endless';
  return 'unknown';
}

// undefined: not an RxJS subscription, or one that ends on its own. Otherwise 'endless' or
// 'unknown'.
function unmanagedSubscription(
  call: CallExpression,
  checker: CheckerAdapter,
  teardown?: AngularTeardown,
): SubscriptionKind | undefined {
  const callee = ts.skipOuterExpressions(call.expression);
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'subscribe') return;
  if (!declaredInPackage(callee, checker, ['rxjs'])) return;
  const { source, effects } = unwrapPipes(callee.expression, checker, teardown);
  let kind = classifySource(source, checker);
  for (const effect of effects) {
    if (effect === 'complete') kind = 'completing';
    // Completing the outer stream can leave an active inner subscription.
    else if (kind === 'completing') kind = 'unknown';
  }
  return kind === 'completing' ? undefined : kind;
}

// --- React
// ---------------------------------------------------------------------------------------------------

function leakOfNode(node: Node, checker: CheckerAdapter): Leak | undefined {
  if (ts.isNewExpression(node)) return leakOfConstructor(node, checker);
  if (!ts.isCallExpression(node)) return;
  const name = calleeName(node);
  if (name === 'setInterval' && isBrowserGlobal(node.expression, checker))
    return { label: 'setInterval()', release: 'clearInterval' };
  const callee = ts.skipOuterExpressions(node.expression);
  if (
    name === 'addEventListener' &&
    ts.isPropertyAccessExpression(callee) &&
    isGlobalEventTarget(callee.expression, checker)
  ) {
    return { label: 'addEventListener()', release: 'removeEventListener' };
  }
  const kind = unmanagedSubscription(node, checker);
  if (kind)
    return {
      label: 'subscribe()',
      release: 'unsubscribe',
      reason: kind === 'unknown' ? SUBSCRIBE_MAY_COMPLETE_REASON : undefined,
    };
}

function leakOfConstructor(node: NewExpression, checker: CheckerAdapter): Leak | undefined {
  if (!ts.isIdentifier(node.expression) || !isBrowserGlobal(node.expression, checker)) return;
  const name = node.expression.text;
  if (DEFINITE_LEAK_CONSTRUCTORS.has(name)) return { label: `new ${name}()`, release: 'close' };
  if (OBSERVER_CONSTRUCTORS.has(name))
    return { label: `new ${name}()`, release: 'disconnect', reason: OBSERVER_REASON };
}

function cleanupInvalidatesFetch(cleanup: EffectCleanup, call: CallExpression, checker: CheckerAdapter): boolean {
  // The stale-response flag belongs to this request only if its promise chain reads that flag.
  let chain: Node = call;
  while (
    ts.isPropertyAccessExpression(chain.parent) &&
    chain.parent.expression === chain &&
    ts.isCallExpression(chain.parent.parent)
  )
    chain = chain.parent.parent;
  return effectDisposes(cleanup, call, checker, (expression) => {
    if (
      !ts.isBinaryExpression(expression) ||
      expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
      !ts.isIdentifier(expression.left) ||
      ![ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.TrueKeyword].includes(expression.right.kind)
    )
      return false;
    const symbol = checker.getSymbolAtLocation(expression.left);
    if (!symbol) return false;
    let read = false;
    walkAll(chain, (node) => {
      if (ts.isIdentifier(node) && checker.getSymbolAtLocation(node) === symbol) read = true;
    });
    return read;
  });
}

function passesSignal(fetchCall: CallExpression): boolean {
  const options = fetchCall.arguments[1] && ts.skipOuterExpressions(fetchCall.arguments[1]);
  return Boolean(
    options && ts.isObjectLiteralExpression(options) && options.properties.some((p) => propertyName(p) === 'signal'),
  );
}

function hasNonEmptyDependencies(effectCall: CallExpression): boolean {
  const dependencies = effectCall.arguments[1] && ts.skipOuterExpressions(effectCall.arguments[1]);
  if (!dependencies) return true;
  return !ts.isArrayLiteralExpression(dependencies) || dependencies.elements.length > 0;
}

function isFireAndForgetMutation(fetchCall: CallExpression): boolean {
  const options = fetchCall.arguments[1] && ts.skipOuterExpressions(fetchCall.arguments[1]);
  if (!options || !ts.isObjectLiteralExpression(options)) return false;
  const isMutation = options.properties.some(
    (p) =>
      ts.isPropertyAssignment(p) &&
      propertyName(p) === 'method' &&
      ts.isStringLiteralLike(p.initializer) &&
      /^(?:POST|PUT|PATCH|DELETE)$/i.test(p.initializer.text),
  );
  if (!isMutation) return false;
  const parent = fetchCall.parent;
  if (ts.isVoidExpression(parent) || ts.isExpressionStatement(parent)) return true;
  if (
    ts.isPropertyAccessExpression(parent) &&
    parent.name.text === 'catch' &&
    ts.isCallExpression(parent.parent) &&
    ts.isExpressionStatement(parent.parent.parent)
  ) {
    return true;
  }
  return false;
}

function checkReactEffect(call: CallExpression, context: PerformanceRuleContext) {
  const effect = effectCallback(call, context.checker);
  if (!effect) return;
  const cleanup = effectCleanup(effect.body);
  walkSkippingFunctions(effect.body, (node) => {
    const leak = leakOfNode(node, context.checker);
    if (
      !leak ||
      effectDisposes(cleanup, node, context.checker, (release) =>
        releases(node, leak.release, release, context.checker),
      )
    )
      return;
    context.report(
      node,
      'react-missing-cleanup',
      `\`${effect.hook}\` allocates \`${leak.label}\` without matching teardown. Return a cleanup callback that disposes this resource.`,
      leak.reason,
    );
  });
  walkAll(effect.body, (node) => {
    if (
      !ts.isCallExpression(node) ||
      !ts.isIdentifier(node.expression) ||
      node.expression.text !== 'fetch' ||
      !isBrowserGlobal(node.expression, context.checker) ||
      passesSignal(node) ||
      cleanupInvalidatesFetch(cleanup, node, context.checker)
    )
      return;
    reportFetch(node, call, effect.hook, context);
  });
}

function reportFetch(
  fetchCall: CallExpression,
  call: CallExpression,
  hook: string,
  context: PerformanceRuleContext,
): void {
  const reason = isFireAndForgetMutation(fetchCall)
    ? 'Fire-and-forget mutating request whose response is unused.'
    : hasNonEmptyDependencies(call)
      ? undefined
      : FETCH_STATIC_DEPS_REASON;
  context.report(
    fetchCall,
    'react-fetch-in-effect-no-abort',
    `\`fetch()\` inside \`${hook}\` has no \`AbortController\` cleanup, so fast navigation or dependency changes can trigger race conditions and stale state updates. Pass \`signal: controller.signal\` and call \`controller.abort()\` in the cleanup function.`,
    reason,
  );
}

function isArrayExpression(expression: Expression, checker: CheckerAdapter) {
  const type = checker.getNonNullableType(checker.getTypeAtLocation(expression));
  const name = type.getSymbol()?.name;
  return name === 'Array' || name === 'ReadonlyArray';
}

function mapCallback(call: CallExpression) {
  const callback = call.arguments[0] && ts.skipOuterExpressions(call.arguments[0]);
  return callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) ? callback : undefined;
}

// A list written out in the source never changes order, so index keys or missing keys cost nothing
// there.
function isStaticList(call: CallExpression, checker: CheckerAdapter): boolean {
  const callee = ts.skipOuterExpressions(call.expression);
  if (!ts.isPropertyAccessExpression(callee) && !ts.isElementAccessExpression(callee)) return false;
  const receiver = callee.expression;
  const target = ts.skipOuterExpressions(receiver);
  if (ts.isArrayLiteralExpression(target)) return true;
  const initializer = ts.isIdentifier(target) ? initializerOf(target, checker) : undefined;
  return initializer !== undefined && ts.isArrayLiteralExpression(ts.skipOuterExpressions(initializer));
}

// The expressions a callback returns, which are the list items it renders.
function returnedExpressions(callback: ArrowFunction | FunctionExpression): Expression[] {
  if (!ts.isBlock(callback.body)) return [ts.skipOuterExpressions(callback.body)];
  const returned: Expression[] = [];
  walkSkippingFunctions(callback.body, (node: Node) => {
    if (ts.isReturnStatement(node) && node.expression) returned.push(ts.skipOuterExpressions(node.expression));
  });
  return returned;
}

function jsxAttributesOf(element: Expression): readonly JsxAttributeLike[] {
  if (ts.isJsxSelfClosingElement(element)) return element.attributes.properties;
  return ts.isJsxElement(element) ? element.openingElement.attributes.properties : [];
}

function indexKeyAttribute(element: Expression, indexName: string): JsxAttributeLike | undefined {
  return jsxAttributesOf(element).find((attribute) => {
    if (!ts.isJsxAttribute(attribute) || !ts.isIdentifier(attribute.name) || attribute.name.text !== 'key')
      return false;
    const value = attribute.initializer;
    const expression =
      value && ts.isJsxExpression(value) && value.expression && ts.skipOuterExpressions(value.expression);
    return Boolean(expression && ts.isIdentifier(expression) && expression.text === indexName);
  });
}

function checkReactIndexKey(call: CallExpression, context: PerformanceRuleContext) {
  const callee = ts.skipOuterExpressions(call.expression);
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'map') return;
  const callback = mapCallback(call);
  const indexParameter = callback?.parameters[1]?.name;
  if (!indexParameter || !ts.isIdentifier(indexParameter)) return;
  const attributes: JsxAttributeLike[] = [];
  for (const item of returnedExpressions(callback)) {
    const attribute = indexKeyAttribute(item, indexParameter.text);
    if (attribute) attributes.push(attribute);
  }
  if (!attributes.length) return;
  if (!isArrayExpression(callee.expression, context.checker) || isStaticList(call, context.checker)) return;
  for (const attribute of attributes) {
    context.report(
      attribute,
      'react-index-as-key',
      `Using the array index \`${indexParameter.text}\` as a React JSX \`key\` breaks reconciliation and component state when items are inserted, deleted, or reordered. Use a stable unique identifier from the item instead.`,
      INDEX_KEY_REASON,
    );
  }
}

// A fresh object only defeats React.memo when the child is memoised, so the tag must resolve to a
// memo() call.
function isMemoComponent(tagName: JsxTagNameExpression, checker: CheckerAdapter) {
  if (!ts.isIdentifier(tagName)) return false;
  const initializer = initializerOf(tagName, checker);
  return (
    initializer !== undefined &&
    ts.isCallExpression(initializer) &&
    importedName(initializer.expression, checker, REACT_MODULES) === 'memo'
  );
}

function checkInlineObjectProps(element: JsxOpeningLikeElement, context: PerformanceRuleContext) {
  const tagName = element.tagName;
  if (!ts.isIdentifier(tagName) || !isMemoComponent(tagName, context.checker)) return;
  for (const attribute of element.attributes.properties) {
    const value = ts.isJsxAttribute(attribute) && attribute.initializer;
    const expression =
      value && ts.isJsxExpression(value) && value.expression && ts.skipOuterExpressions(value.expression);
    if (!expression || !ts.isObjectLiteralExpression(expression)) continue;
    context.report(
      attribute,
      'react-inline-object-in-jsx-prop',
      `Passing an inline object literal to \`<${tagName.text} ${attribute.name.getText()}={{ ... }}>\` creates a new reference on every render, defeating the \`memo()\` wrapper of the child. Hoist static objects to module scope or memoise with \`useMemo\`.`,
      INLINE_OBJECT_REASON,
    );
  }
}

// --- Angular
// -------------------------------------------------------------------------------------------------

function isAngularComponentOrDirective(classNode: ClassDeclaration, checker: CheckerAdapter) {
  const decorators = ts.canHaveDecorators(classNode) ? (ts.getDecorators(classNode) ?? []) : [];
  return decorators.some((decorator: Decorator) => {
    if (!ts.isCallExpression(decorator.expression)) return false;
    const name = importedName(decorator.expression.expression, checker, ANGULAR_MODULES);
    return name === 'Component' || name === 'Directive';
  });
}

function componentMetadata(
  classNode: ClassDeclaration,
  checker: CheckerAdapter,
): { decorator: Decorator; metadata: ObjectLiteralExpression } | undefined {
  const decorators = ts.canHaveDecorators(classNode) ? (ts.getDecorators(classNode) ?? []) : [];
  for (const decorator of decorators) {
    const call = decorator.expression;
    if (!ts.isCallExpression(call) || importedName(call.expression, checker, ANGULAR_MODULES) !== 'Component') continue;
    const metadata = call.arguments[0] && ts.skipOuterExpressions(call.arguments[0]);
    if (metadata && ts.isObjectLiteralExpression(metadata)) return { decorator, metadata };
  }
}

// Zoneless apps do not re-check on every browser event, so OnPush buys little there.
function mentionsZonelessProvider(sourceFile: SourceFile) {
  return sourceFile.text.includes('ZonelessChangeDetection');
}

function checkAngularChangeDetection(classNode: ClassDeclaration, context: PerformanceRuleContext) {
  const component = componentMetadata(classNode, context.checker);
  if (!component || mentionsZonelessProvider(classNode.getSourceFile())) return;
  if (component.metadata.properties.some((property) => propertyName(property) === 'changeDetection')) return;
  context.report(
    component.decorator,
    'angular-default-change-detection',
    'This Angular `@Component` uses the default change detection strategy, re-checking the entire component subtree on every browser event. Set `changeDetection: ChangeDetectionStrategy.OnPush` where inputs are immutable or driven by observables/signals.',
    ON_PUSH_REASON,
  );
}

function thisField(expression: Expression | undefined): string | undefined {
  return expression &&
    ts.isPropertyAccessExpression(expression) &&
    expression.expression.kind === ts.SyntaxKind.ThisKeyword
    ? expression.name.text
    : undefined;
}

function subscriptionField(call: CallExpression): string | undefined {
  const parent = call.parent;
  if (ts.isPropertyDeclaration(parent) && parent.initializer === call) return propertyName(parent);
  if (ts.isBinaryExpression(parent) && parent.right === call && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken)
    return thisField(parent.left);
}

function angularTeardown(classNode: ClassDeclaration, checker: CheckerAdapter): AngularTeardown {
  const teardown: AngularTeardown = { subscriptions: new Set(), notifiers: new Set(), ownedNotifiers: new Set() };
  for (const member of classNode.members) {
    if (
      ts.isPropertyDeclaration(member) &&
      member.initializer &&
      ts.isNewExpression(member.initializer) &&
      importedName(member.initializer.expression, checker, ['rxjs'])?.endsWith('Subject')
    ) {
      const field = propertyName(member);
      if (field) teardown.ownedNotifiers.add(field);
    }
    if (!ts.isMethodDeclaration(member) || propertyName(member) !== 'ngOnDestroy') continue;
    for (const statement of member.body?.statements ?? []) {
      const expression =
        ts.isExpressionStatement(statement) || ts.isReturnStatement(statement) ? statement.expression : undefined;
      if (expression && ts.isCallExpression(expression) && ts.isPropertyAccessExpression(expression.expression)) {
        const callee = expression.expression;
        const field = thisField(callee.expression);
        if (field && callee.name.text === 'unsubscribe') teardown.subscriptions.add(field);
        if (field && callee.name.text === 'next') teardown.notifiers.add(field);
      }
      if (mayExit(statement)) break;
    }
  }
  return teardown;
}

function checkAngularClass(classNode: ClassDeclaration, context: PerformanceRuleContext) {
  if (!ts.canHaveDecorators(classNode) || !ts.getDecorators(classNode)?.length) return;
  checkAngularChangeDetection(classNode, context);
  const component = componentMetadata(classNode, context.checker);
  if (component) checkNgForTrackBy(component.metadata, context);
  if (!isAngularComponentOrDirective(classNode, context.checker)) return;
  const teardown = angularTeardown(classNode, context.checker);
  walkAll(classNode, (node: Node) => {
    if (!ts.isCallExpression(node)) return;
    const field = subscriptionField(node);
    if (field && teardown.subscriptions.has(field)) return;
    const kind = unmanagedSubscription(node, context.checker, teardown);
    if (!kind) return;
    context.report(
      node,
      'angular-subscribe-without-cleanup',
      'This RxJS `.subscribe()` inside an Angular component/directive can outlive the component. Prefer the `async` pipe, `toSignal()`, or place `takeUntilDestroyed()` after operators that create inner subscriptions.',
      kind === 'unknown' ? SUBSCRIBE_MAY_COMPLETE_REASON : undefined,
    );
  });
}

// --- Vue
// -----------------------------------------------------------------------------------------------------

function enclosingScope(node: Node) {
  let current = node.parent;
  while (current && !ts.isFunctionLike(current) && !ts.isSourceFile(current)) current = current.parent;
  return current;
}

function scopeRegistersUnmount(scope: Node | undefined, checker: CheckerAdapter): boolean {
  if (!scope) return false;
  let registers = false;
  walkAll(scope, (node: Node) => {
    if (!ts.isCallExpression(node)) return;
    const name = importedName(node.expression, checker, VUE_MODULES);
    if (name !== 'onUnmounted' && name !== 'onBeforeUnmount' && name !== 'onScopeDispose') return;
    const cleanup = node.arguments[0] && ts.skipOuterExpressions(node.arguments[0]);
    if (
      cleanup &&
      (ts.isArrowFunction(cleanup) || ts.isFunctionExpression(cleanup)) &&
      ts.isBlock(cleanup.body) &&
      cleanup.body.statements.every(ts.isEmptyStatement)
    )
      return;
    if (cleanup) registers = true;
  });
  return registers;
}

function vueLeakInCallback(callback: Node, checker: CheckerAdapter): Leak | undefined {
  let leak: Leak | undefined;
  walkAll(callback, (node: Node) => {
    leak ??= leakOfNode(node, checker);
  });
  return leak;
}

function checkVueMounted(call: CallExpression, context: PerformanceRuleContext) {
  const callback = call.arguments[0] && ts.skipOuterExpressions(call.arguments[0]);
  if (!callback || !ts.isFunctionLike(callback)) return;
  if (!isVueImport(call.expression, context.checker, 'onMounted')) return;
  if (scopeRegistersUnmount(enclosingScope(call), context.checker)) return;
  const leak = vueLeakInCallback(callback, context.checker);
  if (!leak) return;
  context.report(
    call,
    'vue-watch-missing-cleanup',
    `\`onMounted\` registers \`${leak.label}\` without an apparent unmount cleanup, leaking resources when the Vue component unmounts. Release it with \`onUnmounted\` or \`onScopeDispose\`.`,
    leak.reason,
  );
}

function hasKeyProperty(propsArgument: Expression): boolean {
  const props = ts.skipOuterExpressions(propsArgument);
  if (!ts.isObjectLiteralExpression(props)) return false;
  return props.properties.some((property) => ts.isSpreadAssignment(property) || propertyName(property) === 'key');
}

// A props argument that is a variable could hold a key, so only a missing or literal props object
// counts.
function lacksKnownKey(hCall: CallExpression, checker: CheckerAdapter) {
  const propsArgument = hCall.arguments[1];
  if (!propsArgument) return true;
  const props = ts.skipOuterExpressions(propsArgument);
  const isReference = ts.isIdentifier(props) || ts.isCallExpression(props) || ts.isPropertyAccessExpression(props);
  if (isReference) return isChildrenArgument(props, checker);
  return !hasKeyProperty(propsArgument);
}

// `h('li', row)` passes text or an array as the second argument, which Vue reads as children rather
// than props.
function isChildrenArgument(expression: Expression, checker: CheckerAdapter) {
  const type = checker.getNonNullableType(checker.getTypeAtLocation(expression));
  return Boolean(type.flags & (ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike)) || checker.isArrayType?.(type);
}

function checkVueListKey(call: CallExpression, context: PerformanceRuleContext) {
  const callee = ts.skipOuterExpressions(call.expression);
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'map') return;
  const callback = mapCallback(call);
  if (!callback) return;
  const calls = returnedExpressions(callback).filter(ts.isCallExpression);
  if (!calls.length) return;
  if (!isArrayExpression(callee.expression, context.checker) || isStaticList(call, context.checker)) return;
  for (const item of calls) {
    if (!isVueImport(item.expression, context.checker, 'h')) continue;
    if (!lacksKnownKey(item, context.checker)) continue;
    context.report(
      item,
      'vue-v-for-missing-key',
      'Vue `h()` render list item is missing a stable `key` prop, forcing inefficient DOM patching when list items change. Pass `{ key: item.id }` in the props object.',
    );
  }
}

function checkCall(call: CallExpression, context: PerformanceRuleContext) {
  checkReactEffect(call, context);
  checkReactIndexKey(call, context);
  checkVueMounted(call, context);
  checkVueListKey(call, context);
  checkAddEventListener(call, context);
}

function checkFrontendNode(node: Node, context: PerformanceRuleContext) {
  if (ts.isImportDeclaration(node)) checkHeavyBarrelImport(node, context);
  else if (ts.isCallExpression(node)) checkCall(node, context);
  else if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) checkInlineObjectProps(node, context);
  else if (ts.isClassDeclaration(node)) checkAngularClass(node, context);
  else if (isFunctionNode(node)) checkComponentInComponent(node, context);
  else if (isLoop(node)) checkLayoutThrashing(node, context);
}

// Called once per source file; every rule needs `context.checker` and `context.report`.
function checkFrontendFile(sourceFile: SourceFile, context: PerformanceRuleContext) {
  if (isTestSource(sourceFile.fileName)) return;
  walkAll(sourceFile, (node: Node) => checkFrontendNode(node, context));
}

export { checkFrontendFile, checkFrontendNode };
