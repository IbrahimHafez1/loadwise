import { compactSql, containsPlaceholder, createFinding, createOperation } from './operations.js';
import { localStatements } from '../sql/local-statements.js';
import { sqlServerControl, sqlServerIdentifier as identifier, sqlServerNames } from '../sql/sqlserver-control.js';
import type { SqlServerControl } from '../sql/sqlserver-control.js';
import { SqlServerCreation } from './sqlserver-creation.js';
import type { MigrationUnit, OperationPosition } from '../types/migration-operations.js';

const tableName = `${identifier}(?:\\s*\\.\\s*${identifier}){0,2}`;
const key = `${identifier}(?:\\s+(?:ASC|DESC))?`;
const createTable = new RegExp(`^CREATE\\s+TABLE\\s+(${tableName})\\s*\\(`, 'iu');
const createIndex = new RegExp(
  `^CREATE\\s+(?:UNIQUE\\s+)?(?:(?:NON)?CLUSTERED\\s+)?INDEX\\s+(${identifier})\\s+ON\\s+(${tableName})\\s*\\(${key}(?:\\s*,\\s*${key})*\\s*\\)(?:\\s+WITH\\s*\\(\\s*ONLINE\\s*=\\s*(ON|OFF)\\s*\\))?$`,
  'iu',
);
const moduleDefinition = /^(?:CREATE(?:\s+OR\s+ALTER)?|ALTER)\s+(?:PROC(?:EDURE)?|FUNCTION|TRIGGER|VIEW)\b/i;

function creationControl(code: string): SqlServerControl | undefined {
  const control = sqlServerControl(code);
  if (control) return control;
  if (/^USE\b/i.test(code)) return { action: 'unknown-use' };
  if (/^ROLLBACK\b/i.test(code)) return { action: 'unknown-rollback' };
}

export function extractSqlServer(
  text: string,
  file: string,
  position: (offset: number) => Omit<OperationPosition, 'file'>,
) {
  const statements = localStatements(text, true);
  let moduleBatch: number | undefined;
  const operations = statements.flatMap(({ text: sql, code, offset, batch }) => {
    if (moduleDefinition.test(code)) moduleBatch = batch;
    if (batch === moduleBatch) return [];
    const location = { file, ...position(offset), sql };
    const control = creationControl(code);
    if (control) return [createOperation({ ...location, kind: 'other', sqlServerControl: control })];
    if (containsPlaceholder(sql)) return [];
    const table = createTable.exec(code)?.[1];
    if (table)
      return [createOperation({ ...location, kind: 'create-table', table: JSON.stringify(sqlServerNames(table)) })];
    const index = createIndex.exec(code);
    if (!index) return [];
    return [
      createOperation({
        ...location,
        kind: 'create-index',
        index: index[1],
        table: JSON.stringify(sqlServerNames(index[2])),
        online: index[3]?.toUpperCase() === 'ON',
      }),
    ];
  });
  return { operations, statementCount: statements.length };
}

export function checkSqlServerUnit(unit: MigrationUnit) {
  const created = new SqlServerCreation();
  return unit.operations.flatMap((operation) => {
    if (operation.sqlServerControl) {
      created.control(operation.sqlServerControl);
      return [];
    }
    if (operation.builder || (operation.kind !== 'create-table' && operation.kind !== 'create-index')) return [];
    if (!operation.table) return [];
    if (operation.kind === 'create-table') {
      created.add(operation.table);
      return [];
    }
    const match = created.match(operation.table);
    if (match === true || operation.online) return [];
    const finding = createFinding(operation, 'migration-sqlserver-offline-index', {
      message: `SQL Server index ${operation.index} may be built offline and block writes to an existing table.`,
      suggestion: 'Check the target edition, database defaults and supported ONLINE options before deploying.',
      example: {
        before: compactSql(operation.sql),
        after: '-- Review online index eligibility and plan for blocking work when it is unavailable.',
      },
    });
    if (match) finding.contextualReason = match;
    return [finding];
  });
}
