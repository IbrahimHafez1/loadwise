import { ts } from '../engine/compiler.js';
import { findRepeatOwner, outerExpression } from '../collections/repeated.js';
import { isSessionIndependentCheckoutQuery } from './pg-integrity.js';
import { resolveImportedBinding, staticMemberName, unwrapExpression } from '../../shared/analysis/ast-semantics.js';
import type {
  ArrowFunction,
  CallExpression,
  Expression,
  FunctionExpression,
  Identifier,
  NewExpression,
  Node,
  PropertyAccessExpression,
  SourceFile,
  SyntaxKind,
} from 'typescript';
import type { CheckerAdapter, ModuleBinding, PerformanceRuleContext } from '../../shared/types.js';
import type { RepeatOwner } from '../types/repeat-owner.js';
import { normalizeSlashes } from '../../shared/system/posix-path.js';

// The class or factory that creates a client for a driver, and the packages whose typings declare
// it.
interface DriverSpec {
  member: string;
  declarations: string[];
  // True when the package also exports the class as its default (`import OpenAI from 'openai'`).
  defaultExport?: boolean;
}

const pgDriver: DriverSpec = { member: 'Pool', declarations: ['pg', '@types/pg', 'pg-pool', '@types/pg-pool'] };
const drivers = new Map<string, DriverSpec>([
  ['pg', pgDriver],
  ['mongodb', { member: 'MongoClient', declarations: ['mongodb'] }],
  ['@prisma/client', { member: 'PrismaClient', declarations: ['@prisma/client', '.prisma/client'] }],
  ['redis', { member: 'createClient', declarations: ['redis', '@redis/client'] }],
  ['@redis/client', { member: 'createClient', declarations: ['@redis/client'] }],
  ['@aws-sdk/client-s3', { member: 'S3Client', declarations: ['@aws-sdk/client-s3'] }],
  ['openai', { member: 'OpenAI', declarations: ['openai'], defaultExport: true }],
  ['@anthropic-ai/sdk', { member: 'Anthropic', declarations: ['@anthropic-ai/sdk'], defaultExport: true }],
  ['stripe', { member: 'Stripe', declarations: ['stripe'], defaultExport: true }],
]);
const httpModules = new Set(['http', 'https', 'node:http', 'node:https']);
const routeMethods = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'all']);
const driverFiles = new WeakMap<SourceFile, boolean>();
const cachingOperators = (): readonly SyntaxKind[] => [
  ts.SyntaxKind.QuestionQuestionEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.BarBarToken,
];

function containsDriverLiteral(node: Node): true | undefined {
  if (ts.isStringLiteralLike(node) && drivers.has(node.text)) return true;
  return ts.forEachChild(node, containsDriverLiteral);
}

// Escapes can hide a driver from the raw text search, so also check cooked literals in those files.
function mayLoadDriver(file: SourceFile): boolean {
  let mayLoad = driverFiles.get(file);
  if (mayLoad === undefined) {
    mayLoad =
      [...drivers.keys()].some((name) => ["'", '"', '`'].some((quote) => file.text.includes(quote + name + quote))) ||
      (file.text.includes('\\') && containsDriverLiteral(file) === true);
    driverFiles.set(file, mayLoad);
  }
  return mayLoad;
}

// The module export a callee names, through aliased, default, namespace and require bindings:
// exported is a named export, 'default', or '*' for a whole required module. A member of a
// namespace, required module or default import (`pg.Pool`, `pg['Pool']`) is that module's export.
function importedMember(target: Expression, checker: CheckerAdapter): ModuleBinding | undefined {
  const callee = unwrapExpression(target);
  if (ts.isIdentifier(callee)) {
    return resolveImportedBinding(callee, checker, { includeNamespaceImports: false, includeDefaultMembers: true });
  }
  if (!ts.isPropertyAccessExpression(callee) && !ts.isElementAccessExpression(callee)) return;
  const member = staticMemberName(callee);
  const owner = resolveImportedBinding(unwrapExpression(callee.expression), checker, { includeDefaultMembers: true });
  if (member === undefined || !owner || (owner.exported !== '*' && owner.exported !== 'default')) return;
  return { module: owner.module, exported: member };
}

// A package that also exports the class as its default is constructed through a default import
// (`import OpenAI from 'openai'`) or a whole required module (`const Stripe = require('stripe')`).
function isDriverExport(exported: string | undefined, driver: DriverSpec): boolean {
  return exported === driver.member || (driver.defaultExport === true && (exported === 'default' || exported === '*'));
}

function requestHandlerOwner(
  node: Node,
  context: PerformanceRuleContext,
): ArrowFunction | FunctionExpression | undefined {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isPropertyDeclaration(current)) return;
    if (!ts.isFunctionLike(current)) continue;
    if (!ts.isArrowFunction(current) && !ts.isFunctionExpression(current)) return;
    if (ts.isFunctionExpression(current) && current.asteriskToken) return;
    const handler = outerExpression(current);
    const registration = handler.parent;
    if (!ts.isCallExpression(registration) || registration.arguments.at(-1) !== handler) return;
    const callee = unwrapExpression(registration.expression);
    const imported = importedMember(callee, context.checker);
    if (imported?.exported === 'createServer' && httpModules.has(imported.module) && registration.arguments.length <= 2)
      return current;
    if (!ts.isPropertyAccessExpression(callee) && !ts.isElementAccessExpression(callee)) return;
    const method = staticMemberName(callee);
    if (method === undefined || !routeMethods.has(method) || registration.arguments.length < 2) return;
    const router = callee.expression;
    if (
      context.isPackageType(
        router,
        ['@types/express', '@types/express-serve-static-core', 'express-serve-static-core'],
        ['Express', 'Application', 'Router', 'IRouter'],
      ) ||
      context.isPackageType(router, ['fastify'], ['FastifyInstance'])
    )
      return current;
    return;
  }
}

function guardsSharedBinding(
  guard: Expression,
  destination: Expression,
  owner: RepeatOwner,
  checker: CheckerAdapter,
): boolean {
  if (
    !ts.isIdentifier(destination) ||
    !ts.isBinaryExpression(guard) ||
    (guard.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsToken &&
      guard.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken)
  )
    return false;
  const left = unwrapExpression(guard.left);
  const right = unwrapExpression(guard.right);
  const leftIsRead = ts.isIdentifier(left) && left.text === destination.text;
  const read = leftIsRead ? left : right;
  const sentinel = leftIsRead ? right : left;
  if (!ts.isIdentifier(read) || read.text !== destination.text) return false;
  if (
    sentinel.kind !== ts.SyntaxKind.NullKeyword &&
    !(
      ts.isIdentifier(sentinel) &&
      sentinel.text === 'undefined' &&
      checker.getTypeAtLocation(sentinel).flags & ts.TypeFlags.Undefined
    )
  )
    return false;
  const symbol = checker.getSymbolAtLocation(destination);
  const declaration = symbol?.valueDeclaration;
  return (
    !!declaration &&
    symbol === checker.getSymbolAtLocation(read) &&
    (declaration.getSourceFile() !== owner.getSourceFile() ||
      declaration.pos < owner.pos ||
      declaration.end > owner.end)
  );
}

function isOutsideOwner(node: Node, owner: RepeatOwner): boolean {
  return node.getSourceFile() !== owner.getSourceFile() || node.pos < owner.pos || node.end > owner.end;
}

function isPersistentTarget(target: Expression, owner: RepeatOwner, checker: CheckerAdapter): boolean {
  if (ts.isIdentifier(target)) {
    const declaration = checker.getSymbolAtLocation(target)?.valueDeclaration;
    return Boolean(declaration && isOutsideOwner(declaration, owner));
  }
  let root: Expression = target;
  while (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root)) {
    root = unwrapExpression(root.expression);
  }
  if (root.kind === ts.SyntaxKind.ThisKeyword) {
    const thisOwner = thisBindingOwner(target);
    return Boolean(thisOwner && isOutsideOwner(thisOwner, owner));
  }
  if (ts.isIdentifier(root)) {
    const declaration = aliasedDeclaration(root, checker);
    return Boolean(declaration && isOutsideOwner(declaration, owner));
  }
  return false;
}

// An object literal only binds `this` for its methods and accessors, not for property initializers.
function thisBindingOwner(target: Node): Node | undefined {
  for (let child: Node = target, current = target.parent; current; child = current, current = current.parent) {
    if (ts.isClassLike(current)) return current;
    if (ts.isObjectLiteralExpression(current) && ts.isFunctionLike(child) && !ts.isArrowFunction(child)) return current;
  }
}

// Follows `const alias = other` chains so a loop-local alias of shared storage is still shared.
function aliasedDeclaration(identifier: Identifier, checker: CheckerAdapter): Node | undefined {
  let current = identifier;
  for (let depth = 0; depth < 8; depth++) {
    const declaration = resolvedSymbol(current, checker)?.valueDeclaration;
    if (
      !declaration ||
      !ts.isVariableDeclaration(declaration) ||
      !(declaration.parent.flags & ts.NodeFlags.Const) ||
      !declaration.initializer
    )
      return declaration;
    const initializer = unwrapExpression(declaration.initializer);
    if (!ts.isIdentifier(initializer)) return declaration;
    current = initializer;
  }
  return resolvedSymbol(current, checker)?.valueDeclaration;
}

// An imported binding has no value declaration of its own; follow it to the exporting module.
function resolvedSymbol(identifier: Identifier, checker: CheckerAdapter) {
  const symbol = checker.getSymbolAtLocation(identifier);
  return symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
}

function cachedInitialization(node: Node, owner: RepeatOwner, checker: CheckerAdapter) {
  let destination: Expression | undefined;
  for (
    let child: Node = node, parent: Node | undefined = node.parent;
    parent && parent !== owner;
    child = parent, parent = parent.parent
  ) {
    if (ts.isBinaryExpression(parent) && parent.right === child) {
      const operator = parent.operatorToken.kind;
      if (cachingOperators().includes(operator) && isPersistentTarget(unwrapExpression(parent.left), owner, checker))
        return true;
      if (operator === ts.SyntaxKind.EqualsToken) destination = unwrapExpression(parent.left);
    }
    if (destination && ts.isIfStatement(parent) && child === parent.thenStatement) {
      const guard = unwrapExpression(parent.expression);
      if (
        ts.isPrefixUnaryExpression(guard) &&
        guard.operator === ts.SyntaxKind.ExclamationToken &&
        unwrapExpression(guard.operand).getText() === destination.getText() &&
        isPersistentTarget(destination, owner, checker)
      )
        return true;
      if (guardsSharedBinding(guard, destination, owner, checker)) return true;
    }
  }
  return false;
}

function verifiedDriver(target: Expression, driver: DriverSpec, checker: CheckerAdapter) {
  const declarations = checker.getTypeAtLocation(target).getSymbol()?.declarations;
  return declarations?.some((declaration) => {
    const path = normalizeSlashes(declaration.getSourceFile().fileName);
    const marker = '/node_modules/';
    const start = path.lastIndexOf(marker);
    if (start < 0) return false;
    const withinModules = path.slice(start + marker.length);
    return driver.declarations.some((name) => withinModules.startsWith(name + '/'));
  });
}

function checkLostCheckout(query: CallExpression, callee: PropertyAccessExpression, context: PerformanceRuleContext) {
  if (!query.arguments.length || ts.isOptionalChain(query)) return;
  const client = unwrapExpression(callee.expression);
  if (!ts.isAwaitExpression(client)) return;
  const connect = unwrapExpression(client.expression);
  if (
    !ts.isCallExpression(connect) ||
    connect.arguments.length ||
    !ts.isPropertyAccessExpression(connect.expression) ||
    connect.expression.name.text !== 'connect' ||
    ts.isOptionalChain(connect)
  )
    return;
  const pg = pgDriver.declarations;
  if (
    !context.isPackageType(connect.expression.expression, pg, ['Pool']) ||
    !context.isPackageType(client, pg, ['PoolClient'])
  )
    return;
  const advice = isSessionIndependentCheckoutQuery(query)
    ? 'Call `pool.query()` so the pool manages the checkout.'
    : 'Keep the checked-out client for the operation and any session cleanup. Release it in finally after cleanup, or discard it if cleanup fails.';
  context.report(
    connect,
    'pg-unreleased-checkout',
    'This checkout discards the client after query(), so it cannot be released and leaks a pooled connection. ' +
      advice,
  );
}

function checkPoolCreation(node: CallExpression | NewExpression, context: PerformanceRuleContext) {
  const target = node.expression;
  const constructing = ts.isNewExpression(node);
  if (!constructing && ts.isPropertyAccessExpression(target)) {
    if (target.name.text === 'query') checkLostCheckout(node, target, context);
    if (target.name.text !== 'createClient') return;
  }
  if (!mayLoadDriver(node.getSourceFile())) return;
  const imported = importedMember(target, context.checker);
  const driver = imported && drivers.get(imported.module);
  if (!driver || !isDriverExport(imported.exported, driver) || constructing === (driver.member === 'createClient'))
    return;
  const owner = findRepeatOwner(node, context.checker) || requestHandlerOwner(node, context);
  if (
    !owner ||
    cachedInitialization(node, owner, context.checker) ||
    !verifiedDriver(unwrapExpression(target), driver, context.checker)
  )
    return;
  context.report(
    node,
    'pool-created-per-request-or-item',
    `${imported.module}.${driver.member} creates a new client or pool on a repeated path, paying connection setup each time and risking connection exhaustion. Create it once at module scope and reuse it; close it at shutdown.`,
  );
}

export { checkPoolCreation };
