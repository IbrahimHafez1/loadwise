import { compactSql, createFinding, quoteIdentifier, tableKey } from './operations.js';
import type { MigrationFinding, MigrationOperation, MigrationUnit } from '../types/migration-operations.js';

interface TransactionOutcome {
  rolledBack: boolean;
  foreignKeyCheck?: { index: number; schema: string };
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
    const outcome: TransactionOutcome = { rolledBack: Boolean(operation.transactionRollback) };
    const check = operations[index - 1].sqliteForeignKeyCheck;
    const restoration = operations[index + 1];
    if (foreignKeysDisabled && check && restoration?.sqliteForeignKeys === 'enabled' && !restoration.inTransaction) {
      outcome.foreignKeyCheck = { index: index - 1, schema: check };
    }
    for (let current = start + 1; current < index; current++) outcomes.set(current, outcome);
    start = undefined;
  });
  return outcomes;
}

function copiesRowsBeforeSwap(operations: MigrationOperation[], index: number, namedColumns: boolean): boolean {
  const created = operations[index - 2];
  const copied = operations[index - 1];
  const original = operations[index];
  const swapped = operations[index + 1];
  if (
    created?.kind !== 'create-table' ||
    created.createIfAbsent ||
    swapped?.kind !== 'rename-table' ||
    !copied?.sqliteTableKeys ||
    Boolean(copied.sqliteCopyNamesColumns) !== namedColumns
  )
    return false;
  if (created.sqliteMayDiscardRows) return false;
  const replacement = created.sqliteTableKeys?.table;
  const originalKey = original.sqliteTableKeys?.table;
  return (
    replacement !== undefined &&
    originalKey !== undefined &&
    replacement !== originalKey &&
    copied.sqliteTableKeys.table === replacement &&
    swapped.sqliteTableKeys?.table === replacement &&
    copied.sqliteTableKeys.copyFrom === originalKey &&
    swapped.sqliteTableKeys.renamedTo === originalKey
  );
}

// Prisma and drizzle-kit rebuild tables this way, without an explicit transaction or foreign_key_check.
const namedRebuildReason =
  'This drop is part of a table rebuild that copies every row into the replacement before swapping it in. Columns left out of the copy are discarded.';

function checkSqliteUnit(unit: MigrationUnit): MigrationFinding[] {
  const findings = sqliteUnitFindings(unit);
  for (const finding of findings) finding.dialect = 'sqlite';
  return findings;
}

function sqliteUnitFindings({ operations }: MigrationUnit): MigrationFinding[] {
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
    const check = outcome?.foreignKeyCheck;
    if (
      kind === 'drop-table' &&
      check &&
      check.index > index + 1 &&
      tableKey(table, 'sqlite', check.schema) === operation.sqliteTableKeys?.table &&
      copiesRowsBeforeSwap(operations, index, false)
    ) {
      return;
    }
    if (kind === 'drop-table' || kind === 'drop-column') {
      const target =
        kind === 'drop-table'
          ? `table ${tableName}`
          : `column ${quoteIdentifier(operation.columnName, 'sqlite')} of ${tableName}`;
      const suggestion =
        'Keep the old data until a verified migration copies the rows and completes the swap within one transaction.';
      const finding = createFinding(operation, 'migration-breaking-drop', {
        message: `Dropping ${target} can discard existing data. ${suggestion}`,
        suggestion,
        example: { before, after: '-- Copy and verify the existing data before dropping it.' },
      });
      if (kind === 'drop-table' && copiesRowsBeforeSwap(operations, index, true)) {
        finding.contextualReason = namedRebuildReason;
      }
      findings.push(finding);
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
