// One intermediate representation for every migration source (.sql, query literals, schema
// builders), so the rules never look at SQL text or framework APIs directly.
import type {
  FindingText,
  MigrationDialect,
  MigrationFinding,
  MigrationOperation,
  OperationInit,
  OperationKind,
  OperationPosition,
} from '../types/migration-operations.js';

const MIGRATION_RULES = [
  'migration-index-not-concurrent',
  'migration-concurrent-in-transaction',
  'migration-not-null-without-default',
  'migration-volatile-default',
  'migration-column-type-rewrite',
  'migration-set-not-null-scan',
  'migration-constraint-not-valid',
  'migration-constraint-without-index',
  'migration-breaking-drop',
  'migration-breaking-rename',
  'migration-missing-lock-timeout',
  'migration-table-access-exclusive-lock',
  'migration-table-rewrite-command',
  'migration-unparsed',
  'migration-mysql-table-copy',
  'migration-mysql-lock-unspecified',
  'migration-sqlserver-offline-index',
];

const OPERATION_KINDS = new Set<OperationKind>([
  'create-table',
  'create-index',
  'drop-index',
  'add-column',
  'alter-column-type',
  'set-not-null',
  'add-constraint',
  'validate-constraint',
  'drop-constraint',
  'rename-constraint',
  'drop-column',
  'drop-table',
  'rename-column',
  'rename-table',
  // ALTER TABLE forms that take a lock but are otherwise harmless (SET DEFAULT, triggers, ...).
  'alter-table-other',
  'drop-primary-key',
  'truncate',
  'convert-charset',
  'set-lock-timeout',
  'transaction-begin',
  'transaction-end',
  'lock-table-access-exclusive',
  'table-rewrite-command',
  'unparsed',
  'data',
  'other',
]);

// Placeholder spliced into SQL where a template literal has a `${...}` hole.
const DYNAMIC_PLACEHOLDER_PREFIX = '__bpc_dynamic_';
const COMPACT_SQL_LENGTH = 160;

interface Savepoint {
  name: string | undefined;
  emptiedTables: ReadonlySet<string | null>;
}

function createOperation(fields: OperationInit): MigrationOperation {
  if (!OPERATION_KINDS.has(fields.kind)) throw new Error('Unknown migration operation kind: ' + fields.kind);
  return {
    table: null,
    columnName: null,
    concurrent: false,
    notValid: false,
    usingIndex: false,
    inTransaction: false,
    createdInSameUnit: false,
    emptiedInSameUnit: false,
    dynamic: false,
    sql: null,
    ...fields,
  };
}

function containsPlaceholder(value: unknown): boolean {
  return typeof value === 'string' && value.includes(DYNAMIC_PLACEHOLDER_PREFIX);
}

// Postgres folds unquoted names before they reach us, MySQL names are case-insensitive on common
// setups.
function tableKey(name: string | null | undefined, dialect: MigrationDialect, schema?: string): string | null {
  if (!name) return null;
  if (dialect === 'sqlite') {
    const fold = (value: string) => value.replaceAll(/[A-Z]/g, (letter) => letter.toLowerCase());
    return JSON.stringify([schema === undefined ? null : fold(schema), fold(name)]);
  }
  return dialect === 'mysql' ? name.toLowerCase() : JSON.stringify([schema ?? null, name]);
}

function quoteIdentifier(name: string | null | undefined, dialect: MigrationDialect = 'postgres'): string {
  if (!name) return '?';
  if (/^[a-z_][a-z0-9_]*$/.test(name)) return name;
  return dialect === 'mysql' ? '`' + name.replaceAll('`', '``') + '`' : '"' + name.replaceAll('"', '""') + '"';
}

function compactSql(text: string | null | undefined): string {
  if (!text) return '';
  const singleLine = text
    .replaceAll(/--[^\n]*/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim()
    .replace(/;$/, '');
  return singleLine.length > COMPACT_SQL_LENGTH ? singleLine.slice(0, COMPACT_SQL_LENGTH - 3) + '...' : singleLine;
}

interface TableTracking {
  createdTables: Set<string | null>;
  temporaryTables: Set<string | null>;
  droppedExistingTables: Set<string | null>;
  unknownTemporaryTables: boolean;
}

interface SqliteSavepoint {
  name: string | undefined;
  tables: TableTracking;
}

function snapshotTableTracking(state: TableTracking): TableTracking {
  return {
    createdTables: new Set(state.createdTables),
    temporaryTables: new Set(state.temporaryTables),
    droppedExistingTables: new Set(state.droppedExistingTables),
    unknownTemporaryTables: state.unknownTemporaryTables,
  };
}

function tableSchemaForOperation(
  operation: Pick<MigrationOperation, 'kind' | 'table' | 'tableSchema'>,
  dialect: MigrationDialect,
  { temporaryTables, unknownTemporaryTables }: TableTracking,
): string | undefined {
  if (dialect !== 'sqlite' || operation.tableSchema !== undefined) return operation.tableSchema;
  // SQLite looks in temp first for unqualified references. An unqualified CREATE targets main.
  if (operation.kind === 'create-table') return 'main';
  if (temporaryTables.has(tableKey(operation.table, dialect, 'temp'))) return 'temp';
  return unknownTemporaryTables ? undefined : 'main';
}

function annotateSqliteTableKeys(
  operation: MigrationOperation,
  dialect: MigrationDialect,
  { key, schema, renamedKey }: { key: string | null; schema: string | undefined; renamedKey: string | null },
  state: TableTracking,
): void {
  if (dialect !== 'sqlite' || schema === undefined || !key) return;
  const copy = operation.sqliteCopyFrom;
  const copySchema = copy && tableSchemaForOperation({ kind: 'data', ...copy }, 'sqlite', state);
  operation.sqliteTableKeys = {
    table: key,
    renamedTo: renamedKey,
    copyFrom: copySchema === undefined ? undefined : tableKey(copy?.table, 'sqlite', copySchema),
  };
}

function forgetSqliteTableTracking(state: TableTracking): void {
  state.createdTables.clear();
  state.temporaryTables.clear();
  state.unknownTemporaryTables = true;
}

function applySqliteSavepoint(
  dialect: MigrationDialect,
  { kind, savepointAction, savepointName, transactionRollback }: MigrationOperation,
  state: TableTracking,
  savepoints: SqliteSavepoint[],
): TableTracking {
  if (dialect !== 'sqlite') return state;
  if (kind === 'transaction-end') {
    const start = savepoints[0];
    savepoints.length = 0;
    return transactionRollback && start ? snapshotTableTracking(start.tables) : state;
  }
  if (savepointAction === 'create') {
    savepoints.push({ name: savepointName, tables: snapshotTableTracking(state) });
    return state;
  }
  if (savepointAction) {
    const index = savepoints.findLastIndex(({ name }) => name === savepointName);
    if (index !== -1) {
      const { tables } = savepoints[index];
      savepoints.length = savepointAction === 'rollback' ? index + 1 : index;
      return savepointAction === 'rollback' ? snapshotTableTracking(tables) : state;
    }
  }
  if (kind === 'unparsed') forgetSqliteTableTracking(state);
  if (kind === 'unparsed') savepoints.length = 0;
  return state;
}

function trackSqliteTable(
  dialect: MigrationDialect,
  operation: MigrationOperation,
  key: string | null,
  renamedKey: string | null,
  state: TableTracking,
): void {
  if (dialect !== 'sqlite') return;
  const { createdTables, temporaryTables, droppedExistingTables } = state;
  if (operation.kind === 'drop-table') {
    if (key && !operation.createdInSameUnit) droppedExistingTables.add(key);
    createdTables.delete(key);
    temporaryTables.delete(key);
  }
  // IF NOT EXISTS establishes that a temporary table is present, but it might predate this unit.
  if (operation.kind === 'create-table' && key && key === tableKey(operation.table, 'sqlite', 'temp')) {
    temporaryTables.add(key);
  }
  if (renamedKey && temporaryTables.delete(key)) temporaryTables.add(renamedKey);
  // A replacement restored to an existing name inherits the original table's callers.
  if (renamedKey && droppedExistingTables.has(renamedKey)) createdTables.delete(renamedKey);
}

// Fills the per-unit context the rules rely on: transaction state and tables created or emptied
// earlier in the unit.
function annotateUnit(
  operations: MigrationOperation[],
  { inTransaction, dialect }: { inTransaction?: boolean; dialect: MigrationDialect },
): MigrationOperation[] {
  let tableTracking: TableTracking = {
    createdTables: new Set(),
    temporaryTables: new Set(),
    droppedExistingTables: new Set(),
    unknownTemporaryTables: false,
  };
  const emptiedTables = new Set<string | null>();
  let renamedIntoTables = new Set<string | null>();
  let sqliteTransactionStart: { tables: TableTracking; renamed: Set<string | null> } | undefined;
  const savepoints: Savepoint[] = [];
  const sqliteSavepoints: SqliteSavepoint[] = [];
  let explicitTransaction = false;
  for (const operation of operations) {
    tableTracking = applySqliteSavepoint(dialect, operation, tableTracking, sqliteSavepoints);
    if (operation.kind === 'transaction-begin') {
      if (dialect === 'sqlite' && !explicitTransaction) {
        sqliteTransactionStart = {
          tables: snapshotTableTracking(tableTracking),
          renamed: new Set(renamedIntoTables),
        };
      }
      explicitTransaction = true;
    } else if (operation.kind === 'transaction-end') {
      if (operation.transactionRollback && sqliteTransactionStart) {
        tableTracking = sqliteTransactionStart.tables;
        renamedIntoTables = sqliteTransactionStart.renamed;
      }
      sqliteTransactionStart = undefined;
      explicitTransaction = Boolean(operation.transactionChain);
      emptiedTables.clear();
      savepoints.length = 0;
    }
    applySavepoint(operation, savepoints, emptiedTables);
    operation.inTransaction = Boolean(inTransaction || explicitTransaction || operation.explicitTransaction);
    const { createdTables } = tableTracking;
    if (operation.changesSearchPath) forgetUnqualifiedTables(createdTables, emptiedTables, renamedIntoTables);
    const schema = tableSchemaForOperation(operation, dialect, tableTracking);
    const key = tableKey(operation.table, dialect, schema);
    const renamedKey = operation.kind === 'rename-table' ? tableKey(operation.newName, dialect, schema) : null;
    annotateSqliteTableKeys(operation, dialect, { key, schema, renamedKey }, tableTracking);
    if (
      operation.kind === 'create-table' &&
      key &&
      !operation.createIfAbsent &&
      !tableTracking.droppedExistingTables.has(key)
    )
      createdTables.add(key);
    operation.createdInSameUnit = createdTables.has(key);
    operation.emptiedInSameUnit = key !== null && emptiedTables.has(key);
    if (operation.kind === 'drop-index') operation.emptiedTables = new Set(emptiedTables);
    // A name that only exists because this unit renamed a table into it is unknown to running app
    // versions.
    operation.renamedInSameUnit = key !== null && renamedIntoTables.has(key);
    if (renamedKey) {
      if (createdTables.delete(key)) createdTables.add(renamedKey);
      if (emptiedTables.delete(key)) emptiedTables.add(renamedKey);
      renamedIntoTables.add(renamedKey);
      renamedIntoTables.delete(key);
    }
    trackSqliteTable(dialect, operation, key, renamedKey, tableTracking);
    // Inside a transaction the TRUNCATE lock is held, so the table stays empty for the rest of the
    // unit.
    if (operation.kind === 'truncate' && key && operation.inTransaction) emptiedTables.add(key);
  }
  operations.forEach((operation, position: number) => {
    if (operation.kind === 'rename-table') {
      operation.nameRecreatedInSameUnit = isRecreatedInSameTransaction(operations, position, dialect);
    }
  });
  return operations;
}

// Rolling back to a savepoint brings back the rows of tables emptied after it. An unknown savepoint
// proves nothing.
function applySavepoint(
  { savepointAction, savepointName }: MigrationOperation,
  savepoints: Savepoint[],
  emptiedTables: Set<string | null>,
): void {
  if (!savepointAction) return;
  if (savepointAction === 'create') {
    savepoints.push({ name: savepointName, emptiedTables: new Set(emptiedTables) });
    return;
  }
  const position = savepoints.findLastIndex(({ name }) => name === savepointName);
  if (savepointAction === 'rollback') {
    emptiedTables.clear();
    for (const key of savepoints[position]?.emptiedTables ?? []) emptiedTables.add(key);
    savepoints.length = position + 1;
  } else if (position !== -1) savepoints.length = position;
}

function forgetUnqualifiedTables(...tables: Set<string | null>[]): void {
  for (const names of tables) {
    for (const key of names) if (key?.startsWith('[null,')) names.delete(key);
  }
}

// Rename-and-recreate in one transaction: readers never see the old name disappear.
function isRecreatedInSameTransaction(
  operations: MigrationOperation[],
  position: number,
  dialect: MigrationDialect,
): boolean {
  const renamed = operations[position];
  if (!renamed.inTransaction) return false;
  const key = tableKey(renamed.table, dialect, renamed.tableSchema);
  for (const later of operations.slice(position + 1)) {
    if (later.kind === 'transaction-end' || !later.inTransaction) return false;
    if (later.changesSearchPath && !renamed.tableSchema) return false;
    if (
      later.kind === 'create-table' &&
      !later.createIfAbsent &&
      tableKey(later.table, dialect, later.tableSchema) === key
    )
      return true;
  }
  return false;
}

function createFinding(
  operation: OperationPosition,
  ruleId: string,
  { message, suggestion, example }: FindingText,
): MigrationFinding {
  return {
    file: operation.file,
    line: operation.line,
    column: operation.column,
    ruleId,
    message,
    suggestion,
    example,
  };
}

export {
  MIGRATION_RULES,
  OPERATION_KINDS,
  DYNAMIC_PLACEHOLDER_PREFIX,
  createOperation,
  containsPlaceholder,
  tableKey,
  quoteIdentifier,
  compactSql,
  annotateUnit,
  createFinding,
};
