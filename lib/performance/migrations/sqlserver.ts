import { compactSql, containsPlaceholder, createFinding, createOperation } from './operations.js';
import { localStatements } from '../sql/local-statements.js';
import type { MigrationUnit, OperationPosition } from '../types/migration-operations.js';

const identifier = String.raw`(?:\[(?:[^\]]|\]\])+\]|"(?:""|[^"])+"|[a-z_][a-z0-9_$]*)`;
const tableName = `${identifier}(?:\\s*\\.\\s*${identifier}){0,2}`;
const key = `${identifier}(?:\\s+(?:ASC|DESC))?`;
const createTable = new RegExp(`^CREATE\\s+TABLE\\s+(${tableName})\\s*\\(`, 'i');
const createIndex = new RegExp(
  `^CREATE\\s+(?:UNIQUE\\s+)?(?:(?:NON)?CLUSTERED\\s+)?INDEX\\s+(${identifier})\\s+ON\\s+(${tableName})\\s*\\(${key}(?:\\s*,\\s*${key})*\\s*\\)(?:\\s+WITH\\s*\\(\\s*ONLINE\\s*=\\s*(ON|OFF)\\s*\\))?$`,
  'i',
);
const names = new RegExp(identifier, 'gi');

function tableIdentity(text: string): string {
  return JSON.stringify(
    [...text.matchAll(names)].map(([name]) =>
      name.startsWith('[')
        ? name.slice(1, -1).replaceAll(']]', ']')
        : name.startsWith('"')
          ? name.slice(1, -1).replaceAll('""', '"')
          : name,
    ),
  );
}

export function extractSqlServer(
  text: string,
  file: string,
  position: (offset: number) => Omit<OperationPosition, 'file'>,
) {
  const statements = localStatements(text, true);
  const operations = statements.flatMap(({ text: sql, offset }) => {
    if (containsPlaceholder(sql)) return [];
    const location = { file, ...position(offset), sql };
    const table = createTable.exec(sql)?.[1];
    if (table) return [createOperation({ ...location, kind: 'create-table', table: tableIdentity(table) })];
    const index = createIndex.exec(sql);
    if (!index) return [];
    return [
      createOperation({
        ...location,
        kind: 'create-index',
        index: index[1],
        table: tableIdentity(index[2]),
        online: index[3]?.toUpperCase() === 'ON',
      }),
    ];
  });
  return { operations, statementCount: statements.length };
}

export function checkSqlServerUnit(unit: MigrationUnit) {
  return unit.operations.flatMap((operation) => {
    if (operation.kind !== 'create-index' || operation.builder || operation.createdInSameUnit || operation.online)
      return [];
    return [
      createFinding(operation, 'migration-sqlserver-offline-index', {
        message: `SQL Server index ${operation.index} may be built offline and block writes to an existing table.`,
        suggestion: 'Check the target edition, database defaults and supported ONLINE options before deploying.',
        example: {
          before: compactSql(operation.sql),
          after: '-- Review online index eligibility and plan for blocking work when it is unavailable.',
        },
      }),
    ];
  });
}
