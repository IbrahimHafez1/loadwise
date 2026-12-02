import { containsPlaceholder } from './operations.js';
import { mayBeRolledBackToSavepoint, postgresTableIdentity } from './postgres-registry.js';
import type { MigrationOperation, MigrationUnit } from '../types/migration-operations.js';
import type { PostgresTableIdentity } from '../types/postgres-registry.js';

function transactionConnection(operation: MigrationOperation): number | undefined {
  return operation.transactionConnectionScope ?? operation.transactionScope;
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
    Boolean(operation.constraintName && earlier.constraintName === operation.constraintName)
  );
}

export function* tableHistoryInCurrentTransaction(
  operation: MigrationOperation,
  unit: MigrationUnit,
  table: PostgresTableIdentity = operation,
  trackDescendants = operation.kind === 'lock-table-access-exclusive' && !operation.onlyParent,
): Iterable<{ earlier: MigrationOperation; reachesDescendant: boolean }> {
  let tableIdentity = postgresTableIdentity(table);
  if (!operation.inTransaction || !tableIdentity) return;

  const connection = transactionConnection(operation);
  const preceding = unit.operations.slice(0, unit.operations.indexOf(operation));
  const boundary = preceding.findLastIndex(
    (earlier) =>
      !earlier.inTransaction ||
      transactionConnection(earlier) !== connection ||
      earlier.kind === 'transaction-begin' ||
      earlier.kind === 'transaction-end',
  );
  const currentTransaction = preceding.slice(boundary + 1);
  const hasSavepointRollback = currentTransaction.some((earlier) => earlier.savepointAction === 'rollback');
  for (let index = currentTransaction.length - 1; index >= 0; index--) {
    const earlier = currentTransaction[index];
    const changesTableLookup = earlier.changesSearchPath && !table.tableSchema;
    const earlierTable = postgresTableIdentity(earlier);
    const renameTarget =
      earlier.kind === 'rename-table'
        ? postgresTableIdentity({ table: earlier.newName ?? null, tableSchema: earlier.tableSchema })
        : null;
    const changesAlias = changesPossibleTableAlias(earlier, tableIdentity);
    const reachesDescendant = trackDescendants && attachesDescendant(earlier, tableIdentity);
    if (
      !changesTableLookup &&
      !changesAlias &&
      !reachesDescendant &&
      earlierTable !== tableIdentity &&
      renameTarget !== tableIdentity
    )
      continue;
    if (hasSavepointRollback && mayBeRolledBackToSavepoint(currentTransaction, index)) continue;
    if (changesTableLookup || changesAlias) return;
    // Other callback scopes may have rolled back. Ignore changes that do not affect this proof.
    if (earlier.transactionScope !== operation.transactionScope && earlier.transactionScope !== connection) {
      if (changesEvidence(earlier, operation, reachesDescendant)) return;
      continue;
    }
    if (renameTarget === tableIdentity) {
      if (!earlierTable || containsPlaceholder(earlier.table)) return;
      tableIdentity = earlierTable;
      continue;
    }
    if (earlier.kind === 'rename-table' || earlier.kind === 'drop-table') return;
    yield { earlier, reachesDescendant };
    if (earlier.kind === 'create-table' && !earlier.createIfAbsent) return;
  }
}

export function attachedChildWasCreatedInTransaction(attachment: MigrationOperation, unit: MigrationUnit): boolean {
  const child = attachment.postgresPartitionChild ?? (attachment.postgresInheritanceParent && attachment);
  if (!child || containsPlaceholder(child.table)) return false;
  for (const { earlier, reachesDescendant } of tableHistoryInCurrentTransaction(attachment, unit, child, true)) {
    // A new child can already have inherited descendants. Keep the warning if their identity is unknown.
    if (reachesDescendant) return false;
    if (earlier.kind === 'create-table' && !earlier.createIfAbsent) return true;
  }
  return false;
}
