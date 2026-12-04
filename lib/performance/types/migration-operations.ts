// The intermediate representation every migration source (.sql, query literals, schema builders) is
// reduced to.
import type { Node as PgNode } from '@pgsql/types';
import type { ParseErrorInfo } from './pg-statements.js';
import type { SqlServerControl } from '../sql/sqlserver-control.js';

export type MigrationDialect = 'postgres' | 'mysql' | 'sqlite' | 'sqlserver';

export type OperationKind =
  | 'create-table'
  | 'create-index'
  | 'drop-index'
  | 'add-column'
  | 'alter-column-type'
  | 'set-not-null'
  | 'add-constraint'
  | 'validate-constraint'
  | 'drop-constraint'
  | 'rename-constraint'
  | 'drop-column'
  | 'drop-table'
  | 'rename-column'
  | 'rename-table'
  | 'alter-table-other'
  | 'drop-primary-key'
  | 'truncate'
  | 'convert-charset'
  | 'set-lock-timeout'
  | 'transaction-begin'
  | 'transaction-end'
  | 'lock-table-access-exclusive'
  | 'table-rewrite-command'
  | 'unparsed'
  | 'data'
  | 'other';

export type ConstraintType = 'foreign' | 'check' | 'unique' | 'primary' | 'exclusion' | 'other';

/**
 * A column type as the parser names it: `varchar(20)[]` is name `varchar`, modifiers `[20]`, array.
 */
export interface ColumnType {
  name: string | null;
  modifiers: (number | null)[];
  array: boolean;
}

interface CreatedColumn {
  name: string | null;
  type: ColumnType | null;
}

/** Where a migration operation sits in its file. */
export interface OperationPosition {
  file: string;
  line: number;
  column: number;
}

interface InlineConstraint {
  constraintType: ConstraintType;
  constraintName: string | null;
  notValid: boolean;
}

/** What an extractor supplies; `createOperation` fills the rest with defaults. */
export interface OperationInit extends OperationPosition {
  kind: OperationKind;
  table?: string | null;
  tableSchema?: string;
  changesSearchPath?: boolean;
  createIfAbsent?: boolean;
  columnName?: string | null;
  concurrent?: boolean;
  online?: boolean;
  sqlServerControl?: SqlServerControl;
  notValid?: boolean;
  usingIndex?: boolean;
  inTransaction?: boolean;
  createdInSameUnit?: boolean;
  emptiedInSameUnit?: boolean;
  /** DROP INDEX only: the tables known to be empty here, because its own table is resolved later. */
  emptiedTables?: ReadonlySet<string | null>;
  dynamic?: boolean;
  sql?: string | null;
  newName?: string | null;
  index?: string | null;
  indexSchema?: string;
  dropIndexes?: { name: string; schema?: string }[];
  dropCascade?: boolean;
  lockTimeout?: { value: 'enabled' | 'disabled' | 'unknown'; scope: 'session' | 'local' | 'unknown' };
  transactionRollback?: boolean;
  transactionChain?: boolean;
  savepointName?: string;
  savepointAction?: 'create' | 'rollback' | 'release';
  unique?: boolean;
  constraintName?: string | null;
  constraintType?: ConstraintType | null;
  inlineConstraints?: InlineConstraint[];
  checkNotNullColumn?: string | null;
  type?: ColumnType | null;
  columns?: CreatedColumn[];
  notNull?: boolean;
  hasDefault?: boolean;
  hasUsing?: boolean;
  serial?: boolean;
  identity?: boolean;
  generatedStored?: boolean;
  defaultExpression?: PgNode | null;
  /** The migration came from a schema-builder call, not SQL text. */
  builder?: boolean;
  /** An explicit `BEGIN` or transaction wrapper in the migration itself. */
  explicitTransaction?: boolean;
  /** Source position of the framework callback that owns this transaction. */
  transactionScope?: number;
  /** Outermost callback proven to share the connection with this statement. */
  transactionConnectionScope?: number;
  transactionAncestorScopes?: readonly number[];
  onlyParent?: boolean;
  postgresInheritanceParent?: Pick<MigrationOperation, 'table' | 'tableSchema'>;
  postgresPartitionChild?: Pick<MigrationOperation, 'table' | 'tableSchema'>;
  postgresNewSchema?: string;
  postgresLockNowait?: boolean;
  command?: string;
  subtype?: string;
  location?: number;
  /** Offset of the statement in its raw query string; MySQL statements only. */
  statementStart?: number;
  statementKind?: string;
  /** Source table of a SQLite INSERT SELECT that copies every row. */
  sqliteCopyFrom?: { table: string; tableSchema?: string };
  /** The copy names the same plain columns on both sides, so source columns it leaves out are discarded. */
  sqliteCopyNamesColumns?: boolean;
  /** SQLite table keys resolved against the schemas known at this statement. */
  sqliteTableKeys?: { table: string; copyFrom?: string | null; renamedTo: string | null };
  /** Requested SQLite foreign-key enforcement outside a transaction. */
  sqliteForeignKeys?: 'enabled' | 'disabled' | 'unknown';
  /** Schema targeted by an unscoped SQLite foreign_key_check pragma. */
  sqliteForeignKeyCheck?: string;
  /** SQLite replacement table with a conflict algorithm that can skip or discard rows. */
  sqliteMayDiscardRows?: boolean;
  algorithm?: string | null;
  lock?: string | null;
  parseError?: ParseErrorInfo;
  /** Set while a rule treats an interpolated table name as an existing table. */
  assumeTableExists?: boolean;
  renamedInSameUnit?: boolean;
  nameRecreatedInSameUnit?: boolean;
}

export interface MigrationOperation extends OperationInit {
  table: string | null;
  columnName: string | null;
  concurrent: boolean;
  notValid: boolean;
  usingIndex: boolean;
  inTransaction: boolean;
  createdInSameUnit: boolean;
  emptiedInSameUnit: boolean;
  dynamic: boolean;
  sql: string | null;
}

/** The operations of one migration file or one migration class, with the context the rules need. */
export interface MigrationUnit {
  file: string;
  framework: string;
  dialect: MigrationDialect;
  operations: MigrationOperation[];
}

interface FindingExample {
  before: string;
  after: string;
}

export type MigrationFinding = {
  file: string;
  line: number;
  column: number;
  ruleId: string;
  message: string;
  suggestion: string;
  example: FindingExample;
  contextualReason?: string;
  /** Set on SQLite findings, whose SQL the Postgres and MySQL fix builders do not rewrite. */
  dialect?: 'sqlite';
};

/** The text a rule builds into a finding for one operation. */
export interface FindingText {
  message: string;
  suggestion: string;
  example: FindingExample;
}
