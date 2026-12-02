import fs from 'node:fs';
import path from 'node:path';
import { localStatements } from '../sql/local-statements.js';
import { createPositionIndex } from '../sql/locations.js';
import type { DbFinding } from '../types/db-model.js';

const largeTableRows = 1_000;
const sqliteScanRule = 'db-sqlite-large-scan';
const unaliasedFilteredTable = /^SELECT\s+[\w.*\s,]+\s+FROM\s+([a-z_]\w*)\s+WHERE\b/i;
const asciiTableName = /^[a-z_]\w*$/i;

export async function inspectSqlite(directory: string, databaseFile: string, queryFile: string) {
  const filename = path.resolve(directory, databaseFile);
  if (!fs.statSync(filename, { throwIfNoEntry: false })?.isFile())
    throw new Error('SQLite needs an existing database file.');
  const text = fs.readFileSync(path.resolve(directory, queryFile), 'utf8');
  const { DatabaseSync } = await import('node:sqlite');
  const database = new DatabaseSync(filename, { readOnly: true, allowExtension: false });
  const plans: { line: number; column: number; details: string[] }[] = [];
  const notes: string[] = [];
  const findings: DbFinding[] = [];
  try {
    database.exec('PRAGMA query_only = ON; PRAGMA trusted_schema = OFF;');
    const position = createPositionIndex(text);
    const tables = new Map(
      database
        .prepare("SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'table'")
        .all()
        .map(({ name }) => String(name))
        .filter((name) => asciiTableName.test(name))
        .map((name) => [name.toLowerCase(), name]),
    );
    const knownLarge = new Map<string, boolean>();
    const version = database.prepare('SELECT sqlite_version() AS version').get();
    for (const statement of localStatements(text)) {
      const { line, column } = position.fromCharOffset(statement.offset);
      if (!/^SELECT\b/i.test(statement.text)) {
        notes.push(`${queryFile}:${line} is not a SELECT and was skipped.`);
        continue;
      }
      try {
        const details = database
          .prepare('EXPLAIN QUERY PLAN ' + statement.text)
          .all()
          .map(({ detail }) => String(detail));
        plans.push({ line, column, details });
        const filteredTable = unaliasedFilteredTable.exec(statement.text)?.[1]?.toLowerCase();
        if (!filteredTable) continue;
        const table = tables.get(filteredTable);
        if (!table) continue;
        for (const detail of details) {
          // Old SQLite builds say SCAN TABLE. Aliases can look exactly like unrelated table names.
          const scannedTable = /^SCAN (?:TABLE )?([a-z_]\w*)$/i.exec(detail)?.[1]?.toLowerCase();
          if (scannedTable !== filteredTable) continue;
          if (!knownLarge.has(table)) {
            const identifier = '"' + table.replaceAll('"', '""') + '"';
            const sampled = database
              .prepare(`SELECT count(*) AS size FROM (SELECT 1 FROM main.${identifier} LIMIT ${largeTableRows + 1})`)
              .get();
            knownLarge.set(table, Number(sampled?.size) > largeTableRows);
          }
          if (knownLarge.get(table))
            findings.push({
              ruleId: sqliteScanRule,
              file: queryFile,
              line,
              column,
              message: `SQLite plans an unindexed scan of ${table} with over ${largeTableRows} rows. Review the filter and whether a suitable index can narrow the lookup.`,
            });
        }
      } catch {
        notes.push(`${queryFile}:${line} could not be explained by SQLite and was skipped.`);
      }
    }
    return { serverVersion: String(version?.version), plans, notes, findings };
  } finally {
    database.close();
  }
}
