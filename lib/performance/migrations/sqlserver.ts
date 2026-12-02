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
const moduleDefinition = /^(?:CREATE(?:\s+OR\s+ALTER)?|ALTER)\s+(?:PROC(?:EDURE)?|FUNCTION|TRIGGER|VIEW)\b/i;
const creationBoundary = /^(?:USE|ROLLBACK)\b/i;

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
  let moduleBatch: number | undefined;
  const operations = statements.flatMap(({ text: sql, code, offset, batch }) => {
    if (moduleDefinition.test(code)) moduleBatch = batch;
    if (batch === moduleBatch) return [];
    const location = { file, ...position(offset), sql };
    if (creationBoundary.test(code))
      return [createOperation({ ...location, kind: 'other', sqlServerResetsCreation: true })];
    if (containsPlaceholder(sql)) return [];
    const table = createTable.exec(code)?.[1];
    if (table) return [createOperation({ ...location, kind: 'create-table', table: tableIdentity(table) })];
    const index = createIndex.exec(code);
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
  const created = new Set<string>();
  const createdFolded = new Set<string>();
  const createdUnqualified = new Set<string>();
  const createdQualified = new Set<string>();
  return unit.operations.flatMap((operation) => {
    if (operation.sqlServerResetsCreation) {
      for (const evidence of [created, createdFolded, createdUnqualified, createdQualified]) evidence.clear();
      return [];
    }
    if (operation.builder || (operation.kind !== 'create-table' && operation.kind !== 'create-index')) return [];
    if (!operation.table) return [];
    const parts: string[] = JSON.parse(operation.table);
    const name = parts.at(-1)?.toLowerCase();
    const foldedIdentity = operation.table.toLowerCase();
    const alternateCreations = parts.length === 1 ? createdQualified : createdUnqualified;
    if (operation.kind === 'create-table') {
      created.add(operation.table);
      createdFolded.add(foldedIdentity);
      if (name && parts.length === 1) createdUnqualified.add(name);
      if (name && parts.length === 2) createdQualified.add(name);
      return [];
    }
    if (created.has(operation.table) || operation.online) return [];
    const finding = createFinding(operation, 'migration-sqlserver-offline-index', {
      message: `SQL Server index ${operation.index} may be built offline and block writes to an existing table.`,
      suggestion: 'Check the target edition, database defaults and supported ONLINE options before deploying.',
      example: {
        before: compactSql(operation.sql),
        after: '-- Review online index eligibility and plan for blocking work when it is unavailable.',
      },
    });
    if (createdFolded.has(foldedIdentity))
      finding.contextualReason = 'The database collation determines whether these case variants name the same table.';
    else if (name && parts.length <= 2 && alternateCreations.has(name))
      finding.contextualReason =
        'The session default schema and database collation determine whether this is the table created in this migration.';
    return [finding];
  });
}
