// frontend-navigation-without-link: an onClick handler whose only work is navigating to an internal
// path. The element has no href, so crawlers never discover the target and users cannot open it in
// a new tab. Handlers that do anything besides navigating are actions and stay quiet.
import { ts } from '../../engine/compiler.js';
import { constInitializer, isUnshadowedGlobal, unwrapExpression } from '../../../shared/analysis/ast-semantics.js';
import type { CheckerAdapter, PerformanceRuleContext } from '../../../shared/types.js';
import type { Expression, JsxAttribute, JsxOpeningLikeElement } from 'typescript';
import { importedName } from '../frontend-helpers.js';
import { hasPrivateSegment, inPrivatePackage } from './next-routes.js';

const RULE_ID = 'frontend-navigation-without-link';
const ROUTER_HOOKS: ReadonlyArray<{ hook: string; modules: readonly string[]; method?: string }> = [
  { hook: 'useRouter', modules: ['next/navigation', 'next/router'], method: 'push' },
  { hook: 'useNavigate', modules: ['react-router', 'react-router-dom'] },
];
const LINK_TAGS = new Set(['a', 'Link', 'NavLink']);
const JSX_FILE = /\.[jt]sx$/i;
const API_PATH = /^\/api(?:[/?#]|$)/i;
const PRIVATE_TARGET_REASON =
  'The target is a signed-in or transactional page that crawlers never reach; a real link still lets users open it in a new tab.';
const PRIVATE_APP_REASON =
  'This package is a dashboard or admin app that crawlers never reach; a real link still lets users open the page in a new tab.';

interface NavigationTarget {
  /** The target as written, for the message. */
  source: string;
  /** The literal path, or the static start of a template. */
  path: string;
}

// `'/pricing'` or `` `/products/${id}` ``: a same-site page a link could point at. `/api/` targets are
// actions or downloads, not pages.
function internalPath(expression: Expression | undefined): NavigationTarget | undefined {
  const value = unwrapExpression(expression);
  if (!value) return;
  const text = ts.isStringLiteralLike(value)
    ? value.text
    : ts.isTemplateExpression(value)
      ? value.head.text
      : undefined;
  if (!text?.startsWith('/') || text.startsWith('//') || API_PATH.test(text)) return;
  return { source: value.getText(), path: text };
}

// `/account/settings` or `/dashboard?tab=1`: a signed-in area crawlers never reach.
function isPrivateTarget(target: NavigationTarget): boolean {
  return hasPrivateSegment(target.path.split(/[?#]/)[0].split('/').filter(Boolean));
}

function contextualReason(target: NavigationTarget, fileName: string): string | undefined {
  if (isPrivateTarget(target)) return PRIVATE_TARGET_REASON;
  if (inPrivatePackage(fileName)) return PRIVATE_APP_REASON;
}

function routerHookCall(identifier: Expression, checker: CheckerAdapter, wantMethod: boolean): boolean {
  if (!ts.isIdentifier(identifier)) return false;
  const initializer = constInitializer(identifier, checker);
  if (!initializer || !ts.isCallExpression(initializer)) return false;
  return ROUTER_HOOKS.some(
    ({ hook, modules, method }) =>
      Boolean(method) === wantMethod && importedName(initializer.expression, checker, modules) === hook,
  );
}

function isWindowLocation(expression: Expression, checker: CheckerAdapter): boolean {
  const target = unwrapExpression(expression);
  if (isUnshadowedGlobal(target, 'location', checker)) return true;
  return (
    ts.isPropertyAccessExpression(target) &&
    target.name.text === 'location' &&
    isUnshadowedGlobal(unwrapExpression(target.expression), 'window', checker)
  );
}

// The path a single navigation statement goes to: router.push(path), navigate(path),
// location.assign(path) or location.href = path.
function navigationTarget(expression: Expression, checker: CheckerAdapter): NavigationTarget | undefined {
  const node = unwrapExpression(expression);
  if (ts.isCallExpression(node) && node.arguments.length === 1) {
    const callee = unwrapExpression(node.expression);
    if (ts.isPropertyAccessExpression(callee)) {
      const owner = unwrapExpression(callee.expression);
      const isRouterPush = callee.name.text === 'push' && routerHookCall(owner, checker, true);
      const isLocationAssign = callee.name.text === 'assign' && isWindowLocation(owner, checker);
      if (isRouterPush || isLocationAssign) return internalPath(node.arguments[0]);
    } else if (routerHookCall(callee, checker, false)) return internalPath(node.arguments[0]);
    return;
  }
  if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return;
  const assigned = unwrapExpression(node.left);
  const isHref =
    ts.isPropertyAccessExpression(assigned) &&
    assigned.name.text === 'href' &&
    isWindowLocation(assigned.expression, checker);
  if (isHref || isWindowLocation(assigned, checker)) return internalPath(node.right);
}

function handlerNavigation(attribute: JsxAttribute, checker: CheckerAdapter): NavigationTarget | undefined {
  const initializer = attribute.initializer;
  if (!initializer || !ts.isJsxExpression(initializer)) return;
  const handler = unwrapExpression(initializer.expression);
  if (!handler || !(ts.isArrowFunction(handler) || ts.isFunctionExpression(handler))) return;
  if (!ts.isBlock(handler.body)) return navigationTarget(handler.body, checker);
  const [only, ...rest] = handler.body.statements;
  if (only && !rest.length && ts.isExpressionStatement(only)) return navigationTarget(only.expression, checker);
}

function elementTag(element: JsxOpeningLikeElement): string {
  const tag = element.tagName;
  return ts.isIdentifier(tag) ? tag.text : tag.getText();
}

// Called for each JSX opening or self-closing element from the frontend node walk.
function checkNavigationWithoutLink(element: JsxOpeningLikeElement, { checker, report }: PerformanceRuleContext): void {
  for (const attribute of element.attributes.properties) {
    if (!ts.isJsxAttribute(attribute) || !ts.isIdentifier(attribute.name) || attribute.name.text !== 'onClick')
      continue;
    const tag = elementTag(element);
    if (LINK_TAGS.has(tag) || !JSX_FILE.test(element.getSourceFile().fileName)) return;
    const target = handlerNavigation(attribute, checker);
    if (!target) continue;
    report(
      attribute,
      RULE_ID,
      `This <${tag}> navigates to ${target.source} only from onClick, so it has no href: crawlers never discover the target page and users cannot open it in a new tab. Render a <Link href={${target.source}}> (next/link or react-router) or an <a href> styled as needed instead.`,
      contextualReason(target, element.getSourceFile().fileName),
    );
  }
}

export { checkNavigationWithoutLink };
