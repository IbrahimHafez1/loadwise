import path from 'node:path';
import { ts } from '../engine/compiler.js';
import { resolveImportedBinding, resolveRequiredModule } from '../../shared/analysis/ast-semantics.js';
import { isInstalled } from '../analysis/missing-packages.js';
import { declaredTypeOf, resolvedSymbol } from '../schema/ts-helpers.js';
import type { Expression, Node, PropertyAccessExpression } from 'typescript';
import type { CheckerAdapter, ModuleBinding } from '../../shared/types.js';
import type { ModelFamily } from '../types/model-fallback.js';

// A driver client the project builds from an import of a package that is not installed: the package
// and the type name its own declarations would give the client.
interface ImportedClient {
  readonly packageName: string;
  readonly typeName: string;
}

// For each driver, the export names that build a client (by `new` or by a call) and the type names a
// declaration can annotate it with, each mapped to the client's type name. `*` is the whole module
// (`require('ioredis')`).
interface DriverExports {
  readonly constructed?: ReadonlyMap<string, string>;
  readonly called?: ReadonlyMap<string, string>;
  readonly declared: ReadonlyMap<string, string>;
}

const nodeRedisExports: DriverExports = {
  called: new Map([
    ['createClient', 'RedisClientType'],
    ['createCluster', 'RedisClusterType'],
  ]),
  declared: new Map([
    ['RedisClientType', 'RedisClientType'],
    ['RedisClusterType', 'RedisClusterType'],
  ]),
};
const driverExports: Readonly<Record<string, DriverExports>> = {
  pg: {
    constructed: new Map([
      ['Pool', 'Pool'],
      ['Client', 'Client'],
    ]),
    declared: new Map([
      ['Pool', 'Pool'],
      ['Client', 'Client'],
      ['PoolClient', 'PoolClient'],
    ]),
  },
  ioredis: {
    constructed: new Map([
      ['*', 'Redis'],
      ['default', 'Redis'],
      ['Redis', 'Redis'],
      ['Cluster', 'Cluster'],
    ]),
    declared: new Map([
      ['default', 'Redis'],
      ['Redis', 'Redis'],
      ['Cluster', 'Cluster'],
    ]),
  },
  redis: nodeRedisExports,
  '@redis/client': nodeRedisExports,
  knex: {
    called: new Map([
      ['*', 'Knex'],
      ['default', 'Knex'],
      ['knex', 'Knex'],
    ]),
    declared: new Map([['Knex', 'Knex']]),
  },
  kysely: { constructed: new Map([['Kysely', 'Kysely']]), declared: new Map([['Kysely', 'Kysely']]) },
};

// The members a Knex client starts a query with (calling the client itself, `knex('users')`, is the
// other way); Kysely reads start with `selectFrom`.
const CALLED_ROOT = '()';
const knexEntrySteps = new Set([CALLED_ROOT, 'select', 'from', 'table', 'first', 'where', 'count', 'distinct']);
const kyselyEntrySteps = new Set(['selectFrom']);
const MAX_ALIAS_HOPS = 4;

const installedPackages = new Map<string, boolean>();

function installedFrom(packageName: string, sourceFile: Node): boolean {
  const directory = path.dirname(sourceFile.getSourceFile().fileName);
  const key = directory + '\0' + packageName;
  let installed = installedPackages.get(key);
  if (installed === undefined) {
    installed = isInstalled(packageName, directory);
    installedPackages.set(key, installed);
  }
  return installed;
}

// The export a callee such as `Pool`, `pg.Pool`, `Redis.Cluster` or `require('knex')` names.
function calleeBinding(callee: Expression, checker: CheckerAdapter): ModuleBinding | undefined {
  const value = ts.skipOuterExpressions(callee);
  if (ts.isIdentifier(value)) return resolveImportedBinding(value, checker, { includeDefaultMembers: true });
  if (ts.isPropertyAccessExpression(value) && ts.isIdentifier(value.expression)) {
    const owner = resolveImportedBinding(value.expression, checker);
    if (owner && (owner.exported === '*' || owner.exported === 'default'))
      return { module: owner.module, exported: value.name.text };
    return;
  }
  return resolveRequiredModule(value, checker);
}

function clientOf(binding: ModuleBinding | undefined, kind: keyof DriverExports, at: Node): ImportedClient | undefined {
  if (!binding?.exported || !Object.hasOwn(driverExports, binding.module)) return;
  const typeName = driverExports[binding.module][kind]?.get(binding.exported);
  if (typeName === undefined || installedFrom(binding.module, at)) return;
  return { packageName: binding.module, typeName };
}

function clientOfInitializer(
  initializer: Expression,
  checker: CheckerAdapter,
  depth: number,
): ImportedClient | undefined {
  const value = ts.skipOuterExpressions(initializer);
  if (ts.isNewExpression(value)) return clientOf(calleeBinding(value.expression, checker), 'constructed', value);
  if (ts.isCallExpression(value)) return clientOf(calleeBinding(value.expression, checker), 'called', value);
  if (depth < MAX_ALIAS_HOPS && (ts.isIdentifier(value) || ts.isPropertyAccessExpression(value)))
    return clientOfName(value, checker, depth + 1);
}

// The client a name (`pool`, `this.redis`, an imported `db`) is declared or initialized as.
function clientOfName(name: Expression, checker: CheckerAdapter, depth: number): ImportedClient | undefined {
  const symbol = resolvedSymbol(name, checker);
  const declaration = symbol?.valueDeclaration ?? symbol?.declarations?.[0];
  if (!declaration) return;
  const declaredType = declaredTypeOf(declaration);
  if (declaredType) {
    if (!ts.isTypeReferenceNode(declaredType) || !ts.isIdentifier(declaredType.typeName)) return;
    return clientOf(resolveImportedBinding(declaredType.typeName, checker), 'declared', declaredType);
  }
  if (!ts.isVariableDeclaration(declaration) && !ts.isPropertyDeclaration(declaration)) return;
  return declaration.initializer && clientOfInitializer(declaration.initializer, checker, depth);
}

// The driver client `node` names when the driver's package is not installed, so its type is
// unresolved. Reduced precision: the client is recognised from its construction or annotation and a
// verified import, never from its name.
function importedClient(node: Node, checker: CheckerAdapter): ImportedClient | undefined {
  if (!ts.isExpression(node)) return;
  const value = ts.skipOuterExpressions(node);
  if (!ts.isIdentifier(value) && !ts.isPropertyAccessExpression(value)) return;
  if (!(checker.getTypeAtLocation(value).flags & ts.TypeFlags.Any)) return;
  return clientOfName(value, checker, 0);
}

// `knex('users').where(...).first` or `db.selectFrom('users')...executeTakeFirst`: the query builder
// family whose uninstalled client the chain starts from.
function queryBuilderChainFamily(access: PropertyAccessExpression, checker: CheckerAdapter): ModelFamily | undefined {
  let entryStep = access.name.text;
  for (let current = ts.skipOuterExpressions(access.expression); ;) {
    const client = importedClient(current, checker);
    if (client?.packageName === 'knex') return knexEntrySteps.has(entryStep) ? 'knex' : undefined;
    if (client?.packageName === 'kysely') return kyselyEntrySteps.has(entryStep) ? 'kysely' : undefined;
    if (client) return;
    if (ts.isCallExpression(current)) entryStep = CALLED_ROOT;
    else if (ts.isPropertyAccessExpression(current)) entryStep = current.name.text;
    else return;
    current = ts.skipOuterExpressions(current.expression);
  }
}

export { importedClient, queryBuilderChainFamily };
