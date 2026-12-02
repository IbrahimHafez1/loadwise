import { compactSql, createFinding, quoteIdentifier, tableKey } from './operations.js';
import type { MigrationFinding, MigrationOperation, MigrationUnit } from '../types/migration-operations.js';

function objectKey({ table, tableSchema }: { table: string | null; tableSchema?: string }): string | null {
  return tableKey(table, 'sqlite', tableSchema);
}

interface TransactionOutcome {
  rolledBack: boolean;
  foreignKeysDisabled: boolean;
}

function transactionOutcomes(operations: MigrationOperation[]): Map<number, TransactionOutcome> {
  const outcomes = new Map<number, TransactionOutcome>();
  let start: number | undefined;
  let foreignKeysDisabled = false;
  operations.forEach((operation, index) => {
    if (operation.kind === 'unparsed') {
      start = undefined;
      foreignKeysDisabled = false;
    }
    // SQLite ignores writes to foreign_keys while a transaction is active.
    if (operation.sqliteForeignKeys && !operation.inTransaction) {
      foreignKeysDisabled = operation.sqliteForeignKeys === 'disabled';
    }
    if (operation.kind === 'transaction-begin') start = start === undefined ? index : undefined;
    if (operation.kind !== 'transaction-end' || start === undefined) return;
    const outcome = { rolledBack: Boolean(operation.transactionRollback), foreignKeysDisabled };
    for (let current = start + 1; current < index; current++) outcomes.set(current, outcome);
    start = undefined;
  });
  return outcomes;
}

function copiesRowsBeforeSwap(operations: MigrationOperation[], index: number): boolean {
  const created = operations[index - 2];
  const copied = operations[index - 1];
  const original = operations[index];
  const swapped = operations[index + 1];
  if (
    created?.kind !== 'create-table' ||
    created.createIfAbsent ||
    swapped?.kind !== 'rename-table' ||
    !copied?.sqliteCopyFrom
  )
    return false;
  if (created.sqliteMayDiscardRows) return false;
  const replacement = objectKey(created);
  return (
    original.table !== null &&
    replacement !== objectKey(original) &&
    objectKey(copied) === replacement &&
    objectKey(swapped) === replacement &&
    objectKey(copied.sqliteCopyFrom) === objectKey(original) &&
    objectKey({ table: swapped.newName ?? null, tableSchema: swapped.tableSchema }) === objectKey(original)
  );
}

function checkSqliteUnit({ operations }: MigrationUnit): MigrationFinding[] {
  const outcomes = transactionOutcomes(operations);
  const findings: MigrationFinding[] = [];
  operations.forEach((operation, index) => {
    const { kind, table, tableSchema, sql } = operation;
    const before = compactSql(sql);
    if (kind === 'unparsed') {
      const message = 'This SQLite statement is outside the supported migration safety syntax. Review it separately.';
      findings.push(
        createFinding(operation, 'migration-unparsed', {
          message,
          suggestion: message,
          example: { before, after: 'Review this statement with the SQLite version in use.' },
        }),
      );
      return;
    }
    const outcome = outcomes.get(index);
    if (outcome?.rolledBack || !table || operation.createdInSameUnit) return;
    const tableName = [tableSchema, table]
      .filter((name) => name !== undefined)
      .map((name) => quoteIdentifier(name, 'sqlite'))
      .join('.');
    if (kind === 'drop-table' && outcome?.foreignKeysDisabled && copiesRowsBeforeSwap(operations, index)) return;
    if (kind === 'drop-table' || kind === 'drop-column') {
      const target =
        kind === 'drop-table'
          ? `table ${tableName}`
          : `column ${quoteIdentifier(operation.columnName, 'sqlite')} of ${tableName}`;
      const suggestion =
        'Keep the old data until a verified migration copies the rows and completes the swap within one transaction.';
      findings.push(
        createFinding(operation, 'migration-breaking-drop', {
          message: `Dropping ${target} can discard existing data. ${suggestion}`,
          suggestion,
          example: { before, after: '-- Copy and verify the existing data before dropping it.' },
        }),
      );
    }
    if (kind === 'rename-table' || kind === 'rename-column') {
      const suggestion = 'Coordinate the rename with readers and writers still using the old name.';
      findings.push(
        createFinding(operation, 'migration-breaking-rename', {
          message: `Renaming an existing SQLite table or column in ${tableName} can break callers. ${suggestion}`,
          suggestion,
          example: { before, after: '-- Migrate callers before renaming the existing table or column.' },
        }),
      );
    }
  });
  return findings;
}

export { checkSqliteUnit };
