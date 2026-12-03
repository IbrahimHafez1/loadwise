// Display helpers and table-existence checks shared by the PostgreSQL migration rule modules.
import { DYNAMIC_PLACEHOLDER_PREFIX, compactSql, containsPlaceholder, quoteIdentifier } from './operations.js';
import { quoteIdent } from '../db/pg-catalog.js';
import type { MigrationDialect, MigrationOperation } from '../types/migration-operations.js';

const PLACEHOLDER_PATTERN = new RegExp(DYNAMIC_PLACEHOLDER_PREFIX + '\\d+', 'g');

export function display(name: string | null | undefined, dialect: MigrationDialect = 'postgres'): string {
  if (!name) return '?';
  return quoteIdentifier(name, dialect).replaceAll(PLACEHOLDER_PATTERN, '${...}');
}

export function displaySql(text: string | null | undefined): string {
  return compactSql(text).replaceAll(PLACEHOLDER_PATTERN, '${...}');
}

export function displayTable(operation: MigrationOperation, dialect: MigrationDialect = 'postgres'): string {
  return displayRelation(operation.table, operation.tableSchema, dialect);
}

export function displayRelation(
  name: string | null | undefined,
  schema: string | undefined,
  dialect: MigrationDialect,
): string {
  if (dialect === 'postgres' && name && schema)
    return `${quoteIdent(schema)}.${quoteIdent(name)}`.replaceAll(PLACEHOLDER_PATTERN, '${...}');
  return display(name, dialect);
}

// Most lock, rewrite and constraint rules apply only to tables that existed before the migration.
export function isExistingTable(operation: MigrationOperation, createdHere = operation.createdInSameUnit): boolean {
  return (
    Boolean(operation.table) && !createdHere && (operation.assumeTableExists || !containsPlaceholder(operation.table))
  );
}

// A table emptied by TRUNCATE earlier in the same transaction has no rows to scan, rewrite or wait
// on.
export function holdsRows(operation: MigrationOperation): boolean {
  return isExistingTable(operation) && !operation.emptiedInSameUnit;
}
