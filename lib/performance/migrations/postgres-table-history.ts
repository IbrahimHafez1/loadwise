import { containsPlaceholder } from './operations.js';
import { mayBeRolledBackToSavepoint, postgresTableIdentity } from './postgres-registry.js';
import type { MigrationOperation, MigrationUnit } from '../types/migration-operations.js';
import type { PostgresTableIdentity } from '../types/postgres-registry.js';

function transactionConnection(operation: MigrationOperation): number | undefined {
  return operation.transactionConnectionScope ?? operation.transactionScope;
}

function precedingTransactionOperations(operation: MigrationOperation, unit: MigrationUnit): MigrationOperation[] {
  const connection = transactionConnection(operation);
  const preceding = unit.operations.slice(0, unit.operations.indexOf(operation));
  const sameConnection =
    connection === undefined ? preceding : preceding.filter((earlier) => transactionConnection(earlier) === connection);
  const boundary = sameConnection.findLastIndex(
    (earlier) =>
      !earlier.inTransaction ||
      transactionConnection(earlier) !== connection ||
      earlier.kind === 'transaction-begin' ||
      earlier.kind === 'transaction-end',
  );
  return sameConnection.slice(boundary + 1);
}

function isPossibleTableAlias({ table, tableSchema }: PostgresTableIdentity, tableIdentity: string): boolean {
  const [schema, name]: [string | null, string] = JSON.parse(tableIdentity);
  return table === name && (schema === null) !== (tableSchema === undefined);
}

function changesPossibleTableAlias(earlier: MigrationOperation, tableIdentity: string): boolean {
  const { kind, tableSchema, newName } = earlier;
  if (kind === 'rename-table' && isPossibleTableAlias({ table: newName ?? null, tableSchema }, tableIdentity))
    return true;
  if (kind !== 'drop-table' && kind !== 'rename-table' && kind !== 'create-table') return false;
  return isPossibleTableAlias(earlier, tableIdentity);
}

function attachmentParent(operation: MigrationOperation): PostgresTableIdentity | undefined {
  return operation.subtype === 'AT_AttachPartition' ? operation : operation.postgresInheritanceParent;
}

function attachesDescendant(earlier: MigrationOperation, tableIdentity: string): boolean {
  const parent = attachmentParent(earlier);
  return !!parent && (postgresTableIdentity(parent) === tableIdentity || isPossibleTableAlias(parent, tableIdentity));
}

function changesEvidence(
  earlier: MigrationOperation,
  operation: MigrationOperation,
  reachesDescendant: boolean,
): boolean {
  const { kind } = earlier;
  return (
    reachesDescendant ||
    kind === 'drop-table' ||
    kind === 'rename-table' ||
    kind === 'create-table' ||
    Boolean(earlier.postgresNewSchema) ||
    Boolean(operation.constraintName && earlier.constraintName === operation.constraintName)
  );
}

function changesSchemaIdentity(earlier: MigrationOperation, identity: string): boolean {
  if (!earlier.postgresNewSchema) return false;
  const target = { table: earlier.table, tableSchema: earlier.postgresNewSchema };
  return [earlier, target].some((side) => isPossibleTableAlias(side, identity));
}

function changedTableIdentity(operation: MigrationOperation): string | null {
  if (operation.postgresNewSchema)
    return postgresTableIdentity({ table: operation.table, tableSchema: operation.postgresNewSchema });
  if (operation.kind === 'rename-table')
    return postgresTableIdentity({ table: operation.newName ?? null, tableSchema: operation.tableSchema });
  return null;
}
function matchesConstraintAlias(earlier: MigrationOperation, operation: MigrationOperation, identity: string): boolean {
  return (
    operation.kind === 'validate-constraint' &&
    earlier.constraintName === operation.constraintName &&
    isPossibleTableAlias(earlier, identity)
  );
}

function inActiveScope(earlier: MigrationOperation, operation: MigrationOperation): boolean {
  const scope = earlier.transactionScope;
  return (
    scope === undefined ||
    scope === operation.transactionScope ||
    scope === transactionConnection(operation) ||
    operation.transactionAncestorScopes?.includes(scope) === true
  );
}

export function* tableHistoryInCurrentTransaction(
  operation: MigrationOperation,
  unit: MigrationUnit,
  table: PostgresTableIdentity = operation,
  trackDescendants = operation.kind === 'lock-table-access-exclusive' && !operation.onlyParent,
): Iterable<{ earlier: MigrationOperation; reachesDescendant: boolean; matchesAlias: boolean }> {
  let tableIdentity = postgresTableIdentity(table);
  if (!operation.inTransaction || !tableIdentity) return;

  const currentTransaction = precedingTransactionOperations(operation, unit);
  const hasSavepointRollback = currentTransaction.some((earlier) => earlier.savepointAction === 'rollback');
  for (let index = currentTransaction.length - 1; index >= 0; index--) {
    const earlier = currentTransaction[index];
    const changesTableLookup = earlier.changesSearchPath && !table.tableSchema;
    const earlierTable = postgresTableIdentity(earlier);
    const changedIdentity = changedTableIdentity(earlier);
    const changesAlias =
      changesPossibleTableAlias(earlier, tableIdentity) || changesSchemaIdentity(earlier, tableIdentity);
    const matchesAlias = matchesConstraintAlias(earlier, operation, tableIdentity);
    const reachesDescendant = trackDescendants && attachesDescendant(earlier, tableIdentity);
    if (
      !changesTableLookup &&
      !changesAlias &&
      !matchesAlias &&
      !reachesDescendant &&
      earlierTable !== tableIdentity &&
      changedIdentity !== tableIdentity
    )
      continue;
    if (hasSavepointRollback && mayBeRolledBackToSavepoint(currentTransaction, index)) continue;
    if (changesTableLookup || changesAlias) return;
    // Other callback scopes may have rolled back. Ignore changes that do not affect this proof.
    if (!inActiveScope(earlier, operation)) {
      if (changesEvidence(earlier, operation, reachesDescendant)) return;
      continue;
    }
    if (changedIdentity === tableIdentity) {
      if (!earlierTable || containsPlaceholder(earlier.table) || (earlier.postgresNewSchema && !earlier.tableSchema))
        return;
      tableIdentity = earlierTable;
      continue;
    }
    if (changedIdentity || earlier.kind === 'drop-table') return;
    yield { earlier, reachesDescendant, matchesAlias };
    if (earlier.kind === 'create-table' && !earlier.createIfAbsent) return;
  }
}

function newChildAttachments(
  attachment: MigrationOperation,
  lock: MigrationOperation,
  unit: MigrationUnit,
): MigrationOperation[] | undefined {
  const child = attachment.postgresPartitionChild ?? (attachment.postgresInheritanceParent && attachment);
  if (!child || containsPlaceholder(child.table)) return;
  const descendants: MigrationOperation[] = [];
  for (const { earlier, reachesDescendant } of tableHistoryInCurrentTransaction(lock, unit, child, true)) {
    if (reachesDescendant) descendants.push(earlier);
    if (earlier.kind === 'create-table' && !earlier.createIfAbsent) {
      // A later creation with the same name cannot prove which relation was attached.
      if (unit.operations.indexOf(earlier) < unit.operations.indexOf(attachment)) return descendants;
      return;
    }
  }
}

const maxDescendantChecks = 32;

export function attachedSubtreeWasCreatedInTransaction(
  attachment: MigrationOperation,
  lock: MigrationOperation,
  unit: MigrationUnit,
): boolean {
  const pending = [attachment];
  const checked = new Set<MigrationOperation>();
  for (let index = 0; index < pending.length; index++) {
    const current = pending[index];
    if (checked.has(current)) continue;
    if (checked.size >= maxDescendantChecks) return false;
    checked.add(current);
    const descendants = newChildAttachments(current, lock, unit);
    if (!descendants) return false;
    for (const descendant of descendants) pending.push(descendant);
  }
  return true;
}
