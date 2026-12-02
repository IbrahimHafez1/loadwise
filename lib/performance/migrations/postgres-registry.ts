// Apply schema changes in migration order so later rules can use known types, indexes and validated
// checks.
import type { ColumnType, MigrationOperation, MigrationUnit } from '../types/migration-operations.js';
import type { CheckName, NotNullCheck, PostgresRegistry, PostgresTableIdentity } from '../types/postgres-registry.js';
import { tableKey } from './operations.js';

export function postgresTableIdentity({ table, tableSchema }: PostgresTableIdentity): string | null {
  return tableKey(table, 'postgres', tableSchema);
}

function createPostgresRegistry(): PostgresRegistry {
  return { columnTypes: new Map(), notNullChecks: new Map(), indexTables: new Map() };
}

function tableEntry<Key, Value>(map: Map<string, Map<Key, Value>>, table: string): Map<Key, Value> {
  const existing = map.get(table);
  if (existing) return existing;
  const created = new Map<Key, Value>();
  map.set(table, created);
  return created;
}

function renameEntry<Key, Value>(map: Map<Key, Value> | undefined, from: Key, to: Key | null | undefined): void {
  if (!map?.has(from)) return;
  const entry = map.get(from);
  if (to && entry !== undefined) map.set(to, entry);
  map.delete(from);
}

function updateColumnChecks(
  checks: Map<CheckName, NotNullCheck> | undefined,
  column: string | null,
  replacement?: string | null,
): void {
  if (!checks) return;
  for (const [name, check] of checks) {
    if (column && check.column !== column) continue;
    if (column && replacement) check.column = replacement;
    else checks.delete(name);
  }
}

function updateConstraintName(
  checks: Map<CheckName, NotNullCheck> | undefined,
  oldName: CheckName,
  newName: string | null | undefined,
): void {
  if (!checks) return;
  if (checks.has(oldName)) {
    renameEntry(checks, oldName, newName);
    return;
  }
  // PostgreSQL picks names for unnamed checks. An unknown name may refer to any one of them.
  for (const name of checks.keys()) if (typeof name === 'symbol') checks.delete(name);
}

// Repoints (or, with `to` null, forgets) the indexes of a renamed or dropped table.
function renameIndexTable(
  indexTables: PostgresRegistry['indexTables'],
  from: string,
  to?: PostgresTableIdentity,
): void {
  for (const [index, table] of indexTables) {
    if (postgresTableIdentity(table) !== from) continue;
    if (to) indexTables.set(index, to);
    else indexTables.delete(index);
  }
}

// A rollback only reverts renames made after its savepoint was created. An unknown savepoint proves
// nothing, so it may revert any earlier rename.
function renameFollowsRolledBackSavepoint(earlier: MigrationOperation[], renamePosition: number): boolean {
  const savepoints: { name: string | undefined; position: number }[] = [];
  for (const [position, { savepointAction, savepointName }] of earlier.entries()) {
    if (!savepointAction) continue;
    if (savepointAction === 'create') {
      savepoints.push({ name: savepointName, position });
      continue;
    }
    const index = savepoints.findLastIndex(({ name }) => name === savepointName);
    if (savepointAction === 'release') {
      if (index !== -1) savepoints.length = index;
      continue;
    }
    if (index === -1) {
      if (position > renamePosition) return true;
      continue;
    }
    if (position > renamePosition && savepoints[index].position < renamePosition) return true;
    savepoints.length = index + 1;
  }
  return false;
}

function indexTargetContext(
  { name, schema }: { name: string | null | undefined; schema?: string },
  earlier: MigrationOperation[],
  registry: PostgresRegistry,
  emptiedTables: MigrationOperation['emptiedTables'],
) {
  const index = tableKey(name, 'postgres', schema);
  // A bare name could resolve to a different index earlier in the server search path.
  const table = index && registry.indexTables.get(index);
  if (!table) return;
  const tableIdentity = postgresTableIdentity(table);
  // An unqualified index lookup refers to the search path in effect at this statement.
  const lastSearchPathChange = earlier.findLastIndex((operation) => operation.changesSearchPath);
  const recent = schema ? earlier : earlier.slice(lastSearchPathChange + 1);
  // Truncation evidence recorded before a search-path change may describe a different index's table.
  const searchPathChanged = !schema && lastSearchPathChange >= 0;
  // The registry cannot undo a rename that a savepoint rollback reverted, so it may map this index to
  // a name that now belongs to another table. A bare name may match any schema, a qualified one only its own.
  const renameMayBeRolledBack = earlier.some(
    (operation, position) =>
      operation.kind === 'rename-table' &&
      (operation.table === table.table || operation.newName === table.table) &&
      (!schema || !operation.tableSchema || operation.tableSchema === schema) &&
      renameFollowsRolledBackSavepoint(earlier, position),
  );
  return {
    table,
    created: recent.some(
      (previous) =>
        (postgresTableIdentity(previous) === tableIdentity && previous.createdInSameUnit) ||
        (previous.kind === 'create-index' && tableKey(previous.index, 'postgres', previous.indexSchema) === index),
    ),
    emptied: !renameMayBeRolledBack && !searchPathChanged && emptiedTables?.has(tableIdentity),
  };
}

// For multiple indexes, every target must be proven safe before the statement can be exempted.
function resolveDroppedIndexTable(
  operation: MigrationOperation,
  unit: MigrationUnit,
  registry: PostgresRegistry,
): void {
  if (operation.kind !== 'drop-index' || operation.table) return;
  const earlier = unit.operations.slice(0, unit.operations.indexOf(operation));
  const targets = (operation.dropIndexes ?? [{ name: operation.index, schema: operation.indexSchema }]).map((target) =>
    indexTargetContext(target, earlier, registry, operation.emptiedTables),
  );
  if (targets.length === 0) return;
  if (targets.length === 1 && targets[0]) Object.assign(operation, targets[0].table);
  operation.createdInSameUnit = targets.every((target) => target?.created);
  operation.emptiedInSameUnit = targets.every((target) => target?.created || target?.emptied);
}

// A qualified and an unqualified name may be the same table, so a change through one makes what is
// recorded under the other uncertain.
function forgetAliasRecords<Entry>(
  records: Map<string, Entry>,
  operation: MigrationOperation,
  forgetEntry: (entry: Entry, operation: MigrationOperation) => void,
): void {
  const { table, tableSchema } = operation;
  const tableChanged = operation.kind === 'rename-table' || operation.kind === 'drop-table';
  for (const [key, entry] of records) {
    const [schema, name]: (string | null)[] = JSON.parse(key);
    const oneIsUnqualified = (schema === null) !== !tableSchema;
    if (name !== table || !oneIsUnqualified) continue;
    if (tableChanged) records.delete(key);
    else forgetEntry(entry, operation);
  }
}

const TYPE_CHANGING_KINDS = new Set(['add-column', 'alter-column-type', 'drop-column', 'rename-column']);

function forgetColumnTypes(types: Map<string | null, ColumnType | null>, operation: MigrationOperation): void {
  if (!TYPE_CHANGING_KINDS.has(operation.kind)) return;
  types.delete(operation.columnName);
  if (operation.newName) types.delete(operation.newName);
}

function forgetChecks(checks: Map<CheckName, NotNullCheck>, operation: MigrationOperation): void {
  const { kind, columnName, constraintName } = operation;
  if (kind === 'drop-column' || kind === 'rename-column') updateColumnChecks(checks, columnName);
  if (kind === 'drop-constraint' || kind === 'rename-constraint') updateConstraintName(checks, constraintName, null);
}

function recordOperation(registry: PostgresRegistry, operation: MigrationOperation): void {
  const { columnName } = operation;
  if (operation.kind === 'drop-index') {
    const objects = operation.dropIndexes ?? [{ name: operation.index, schema: operation.indexSchema }];
    for (const { name, schema } of objects) {
      const index = tableKey(name, 'postgres', schema);
      if (index) registry.indexTables.delete(index);
    }
    return;
  }
  const table = postgresTableIdentity(operation);
  if (!table) return;
  forgetAliasRecords(registry.columnTypes, operation, forgetColumnTypes);
  forgetAliasRecords(registry.notNullChecks, operation, forgetChecks);
  switch (operation.kind) {
    case 'create-table':
      for (const column of operation.columns ?? [])
        tableEntry(registry.columnTypes, table).set(column.name, column.type);
      break;
    case 'add-column':
    case 'alter-column-type':
      if (operation.type) tableEntry(registry.columnTypes, table).set(columnName, operation.type);
      break;
    case 'drop-column':
      registry.columnTypes.get(table)?.delete(columnName);
      updateColumnChecks(registry.notNullChecks.get(table), columnName);
      break;
    case 'rename-column':
      renameEntry(registry.columnTypes.get(table), columnName, operation.newName);
      updateColumnChecks(registry.notNullChecks.get(table), columnName, operation.newName);
      break;
    case 'rename-table': {
      const replacement = { table: operation.newName ?? null, tableSchema: operation.tableSchema };
      const renamed = postgresTableIdentity(replacement);
      renameEntry(registry.columnTypes, table, renamed);
      renameEntry(registry.notNullChecks, table, renamed);
      renameIndexTable(registry.indexTables, table, renamed ? replacement : undefined);
      break;
    }
    case 'drop-table':
      registry.columnTypes.delete(table);
      registry.notNullChecks.delete(table);
      renameIndexTable(registry.indexTables, table);
      break;
    case 'create-index': {
      const index = tableKey(operation.index, 'postgres', operation.indexSchema);
      if (index) registry.indexTables.set(index, { table: operation.table, tableSchema: operation.tableSchema });
      break;
    }
    case 'add-constraint':
      if (operation.checkNotNullColumn) {
        tableEntry(registry.notNullChecks, table).set(operation.constraintName ?? Symbol(), {
          column: operation.checkNotNullColumn,
          validated: !operation.notValid,
        });
      }
      break;
    case 'drop-constraint':
    case 'rename-constraint':
      updateConstraintName(registry.notNullChecks.get(table), operation.constraintName, operation.newName);
      break;
    case 'validate-constraint': {
      const check = registry.notNullChecks.get(table)?.get(operation.constraintName);
      if (check) check.validated = true;
      break;
    }
    default:
      break;
  }
}

function hasValidatedNotNullCheck(registry: PostgresRegistry, operation: MigrationOperation): boolean {
  const table = postgresTableIdentity(operation);
  const checks = table === null ? undefined : registry.notNullChecks.get(table);
  return [...(checks?.values() ?? [])].some((check) => check.column === operation.columnName && check.validated);
}

export { createPostgresRegistry, hasValidatedNotNullCheck, resolveDroppedIndexTable, recordOperation };
