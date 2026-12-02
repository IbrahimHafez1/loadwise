import { containsPlaceholder, createOperation } from './operations.js';
import type { OffsetMapper, SqlExtraction } from '../types/migration-extraction.js';
import type { MigrationOperation, OperationInit } from '../types/migration-operations.js';

interface Token {
  text: string;
  offset: number;
  name?: string;
  word?: string;
  literal?: string;
}

type StatementFields = Omit<OperationInit, 'file' | 'line' | 'column'>;

const identifierWord = /^[\p{L}_][\p{L}\p{N}_$]*$/u;
const sqlTokens =
  /(--[^\r\n]*|\/\*[\s\S]*?\*\/|\s+)|("(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\])|('(?:[^']|'')*')|([\p{L}\p{N}_$]+)|([\s\S])/gu;
const recognizedPragmas = new Set(['FOREIGN_KEYS', 'DEFER_FOREIGN_KEYS', 'FOREIGN_KEY_CHECK']);

function sqlitePragma(tokens: Token[]): StatementFields | undefined {
  const nameIndex = tokens[2]?.text === '.' && tokens[1]?.name ? 3 : 1;
  const name = tokens[nameIndex]?.name?.toUpperCase();
  if (!name || !recognizedPragmas.has(name)) return;
  if (name === 'FOREIGN_KEY_CHECK') {
    const database = nameIndex === 1 ? 'main' : tokens[1].name;
    return tokens.length === nameIndex + 1 ? { kind: 'other', sqliteForeignKeyCheck: database } : { kind: 'other' };
  }
  if (name !== 'FOREIGN_KEYS' || tokens.length === nameIndex + 1) return { kind: 'other' };

  const operator = tokens[nameIndex + 1]?.text;
  const valueToken = tokens[nameIndex + 2];
  const value =
    (operator === '=' && tokens.length === nameIndex + 3) ||
    (operator === '(' && tokens[nameIndex + 3]?.text === ')' && tokens.length === nameIndex + 4)
      ? (valueToken?.word ?? (valueToken?.name ?? valueToken?.literal)?.toUpperCase())
      : undefined;
  if (value && ['0', 'OFF', 'FALSE', 'NO'].includes(value)) return { kind: 'other', sqliteForeignKeys: 'disabled' };
  if (value && ['1', 'ON', 'TRUE', 'YES'].includes(value)) return { kind: 'other', sqliteForeignKeys: 'enabled' };
  return { kind: 'other', sqliteForeignKeys: 'unknown' };
}

function keyword(tokens: Token[], index: number, ...words: string[]): boolean {
  return words.every((word, offset) => tokens[index + offset]?.word === word);
}

function relation(tokens: Token[], index: number) {
  const first = tokens[index]?.name;
  if (!first) return;
  if (tokens[index + 1]?.text !== '.') return { table: first, next: index + 1 };
  const table = tokens[index + 2]?.name;
  if (table) return { table, tableSchema: first, next: index + 3 };
}

function afterColumns(tokens: Token[], start: number): number | undefined {
  if (tokens[start]?.text !== '(') return;
  let depth = 0;
  for (let index = start; index < tokens.length; index++) {
    if (tokens[index].text === '(') depth++;
    if (tokens[index].text === ')' && --depth === 0) return index + 1;
  }
}

function sqliteCreate(tokens: Token[], index: number, temporary = false): StatementFields | undefined {
  const createIfAbsent = keyword(tokens, index, 'IF', 'NOT', 'EXISTS');
  const target = relation(tokens, index + (createIfAbsent ? 3 : 0));
  if (!target) return;
  if (temporary && target.tableSchema && target.tableSchema.toLowerCase() !== 'temp') return;
  const end = afterColumns(tokens, target.next);
  if (end === undefined || end === target.next + 2) return;
  const tail = tokens
    .slice(end)
    .map((token) => token.word ?? token.text)
    .join(' ');
  if (!/^(?:|STRICT|WITHOUT ROWID|STRICT , WITHOUT ROWID|WITHOUT ROWID , STRICT)$/.test(tail)) return;
  const sqliteMayDiscardRows = tokens.some(
    (_token, index) =>
      keyword(tokens, index, 'ON', 'CONFLICT', 'IGNORE') || keyword(tokens, index, 'ON', 'CONFLICT', 'REPLACE'),
  );
  return {
    kind: 'create-table',
    table: target.table,
    tableSchema: temporary ? 'temp' : target.tableSchema,
    createIfAbsent,
    sqliteMayDiscardRows,
  };
}

function sqliteAlter(tokens: Token[]): StatementFields | undefined {
  const target = relation(tokens, 2);
  if (!target) return;
  const { table, tableSchema, next } = target;
  const identity = { table, tableSchema };
  if (keyword(tokens, next, 'RENAME', 'TO') && next + 3 === tokens.length && tokens[next + 2]?.name) {
    return { ...identity, kind: 'rename-table', newName: tokens[next + 2].name };
  }
  if (
    keyword(tokens, next, 'RENAME', 'COLUMN') &&
    keyword(tokens, next + 3, 'TO') &&
    next + 5 === tokens.length &&
    tokens[next + 2]?.name &&
    tokens[next + 4]?.name
  ) {
    return { ...identity, kind: 'rename-column', columnName: tokens[next + 2].name, newName: tokens[next + 4].name };
  }
  // SQLite also permits omitting COLUMN in DROP and RENAME.
  if (
    keyword(tokens, next, 'RENAME') &&
    keyword(tokens, next + 2, 'TO') &&
    next + 4 === tokens.length &&
    tokens[next + 1]?.name &&
    tokens[next + 3]?.name
  ) {
    return { ...identity, kind: 'rename-column', columnName: tokens[next + 1].name, newName: tokens[next + 3].name };
  }
  if (keyword(tokens, next, 'DROP')) {
    const columnIndex = next + (keyword(tokens, next + 1, 'COLUMN') ? 2 : 1);
    if (columnIndex + 1 === tokens.length && tokens[columnIndex]?.name) {
      return { ...identity, kind: 'drop-column', columnName: tokens[columnIndex].name };
    }
  }
  if (keyword(tokens, next, 'ADD') && tokens[next + (keyword(tokens, next + 1, 'COLUMN') ? 2 : 1)]?.name)
    return { ...identity, kind: 'add-column' };
}

function sqliteCopy(tokens: Token[]): StatementFields {
  if (!keyword(tokens, 0, 'INSERT', 'INTO')) return { kind: 'data' };
  const target = relation(tokens, 2);
  if (!target) return { kind: 'data' };
  const select = tokens[target.next]?.text === '(' ? afterColumns(tokens, target.next) : target.next;
  if (select === undefined || !keyword(tokens, select, 'SELECT')) return { kind: 'data' };
  // A named projection cannot establish that every source column survives the rebuild.
  if (tokens[select + 1]?.text !== '*' || !keyword(tokens, select + 2, 'FROM')) return { kind: 'data' };
  const source = relation(tokens, select + 3);
  if (!source || source.next !== tokens.length) return { kind: 'data' };
  return {
    kind: 'data',
    table: target.table,
    tableSchema: target.tableSchema,
    sqliteCopyFrom: { table: source.table, tableSchema: source.tableSchema },
  };
}

function sqliteIndex(tokens: Token[], index: number): StatementFields | undefined {
  const name = relation(tokens, index + (keyword(tokens, index, 'IF', 'NOT', 'EXISTS') ? 3 : 0));
  if (!name || !keyword(tokens, name.next, 'ON')) return;
  const table = relation(tokens, name.next + 1);
  const columns = table && afterColumns(tokens, table.next);
  if (columns === undefined) return;
  if (columns === tokens.length || (keyword(tokens, columns, 'WHERE') && columns + 1 < tokens.length))
    return { kind: 'other' };
}

function sqliteSavepoint(tokens: Token[]): StatementFields | undefined {
  const command = tokens[0]?.word;
  let nameIndex = 1;
  if (command === 'ROLLBACK') {
    if (keyword(tokens, nameIndex, 'TRANSACTION')) nameIndex++;
    if (!keyword(tokens, nameIndex, 'TO')) return;
    nameIndex++;
  } else if (command !== 'SAVEPOINT' && command !== 'RELEASE') {
    return;
  }
  if (command !== 'SAVEPOINT' && keyword(tokens, nameIndex, 'SAVEPOINT')) nameIndex++;
  const name = tokens[nameIndex]?.name ?? tokens[nameIndex]?.literal;
  if (name === undefined || tokens.length !== nameIndex + 1) return;
  return {
    // Retain the coverage finding until migration rules model operations inside savepoints.
    kind: 'unparsed',
    savepointAction: command === 'SAVEPOINT' ? 'create' : command === 'RELEASE' ? 'release' : 'rollback',
    savepointName: name.replaceAll(/[A-Z]/g, (letter) => letter.toLowerCase()),
  };
}

function statement(tokens: Token[]): StatementFields | undefined {
  if (keyword(tokens, 0, 'CREATE', 'TABLE')) return sqliteCreate(tokens, 2);
  if (keyword(tokens, 0, 'CREATE', 'TEMP', 'TABLE') || keyword(tokens, 0, 'CREATE', 'TEMPORARY', 'TABLE')) {
    return sqliteCreate(tokens, 3, true);
  }
  if (keyword(tokens, 0, 'DROP', 'TABLE')) {
    const target = relation(tokens, keyword(tokens, 2, 'IF', 'EXISTS') ? 4 : 2);
    return target?.next === tokens.length
      ? { kind: 'drop-table', table: target.table, tableSchema: target.tableSchema }
      : undefined;
  }
  if (keyword(tokens, 0, 'ALTER', 'TABLE')) return sqliteAlter(tokens);
  const words = tokens.map((token) => token.word ?? '?').join(' ');
  if (/^BEGIN(?: (?:DEFERRED|IMMEDIATE|EXCLUSIVE))?(?: TRANSACTION)?$/.test(words))
    return { kind: 'transaction-begin' };
  if (/^(?:COMMIT|END|ROLLBACK)(?: TRANSACTION)?$/.test(words))
    return { kind: 'transaction-end', transactionRollback: keyword(tokens, 0, 'ROLLBACK') };
  if (keyword(tokens, 0, 'INSERT')) return sqliteCopy(tokens);
  if (['SELECT', 'UPDATE', 'DELETE', 'REPLACE'].includes(tokens[0]?.word ?? '')) return { kind: 'data' };
  if (keyword(tokens, 0, 'PRAGMA')) return sqlitePragma(tokens);
  if (keyword(tokens, 0, 'CREATE', 'INDEX')) return sqliteIndex(tokens, 2);
  if (keyword(tokens, 0, 'CREATE', 'UNIQUE', 'INDEX')) return sqliteIndex(tokens, 3);
  return sqliteSavepoint(tokens);
}

function extractSqlite(sql: string, file: string, mapOffset: OffsetMapper): SqlExtraction {
  const operations: MigrationOperation[] = [];
  let tokens: Token[] = [];
  let invalid = false;
  const flush = (end: number) => {
    if (!tokens.length) return;
    const start = tokens[0].offset;
    const text = sql.slice(start, end);
    const dynamic = containsPlaceholder(text);
    const fields = dynamic || invalid ? undefined : statement(tokens);
    operations.push(createOperation({ file, sql: text, dynamic, ...mapOffset(start), kind: 'unparsed', ...fields }));
    tokens = [];
    invalid = false;
  };
  for (const match of sql.matchAll(sqlTokens)) {
    const [text, trivia, identifier, literal, rawWord, punctuation] = match;
    if (trivia) continue;
    const offset = match.index;
    invalid ||= Boolean(punctuation && ('"\'`[]'.includes(punctuation) || sql.startsWith('/*', offset)));
    if (text === ';') {
      // Trigger bodies contain statement terminators. An unsupported trigger makes the remainder
      // of this SQL literal unsafe to split into statements.
      if (
        keyword(tokens, 0, 'CREATE', 'TRIGGER') ||
        keyword(tokens, 0, 'CREATE', 'TEMP', 'TRIGGER') ||
        keyword(tokens, 0, 'CREATE', 'TEMPORARY', 'TRIGGER')
      )
        break;
      flush(offset);
      continue;
    }
    const name = identifier
      ? identifier.slice(1, -1).replaceAll(identifier[0] + identifier[0], identifier[0])
      : rawWord && identifierWord.test(rawWord)
        ? rawWord
        : undefined;
    tokens.push({
      text,
      offset,
      name,
      word: rawWord?.toUpperCase(),
      literal: literal?.slice(1, -1).replaceAll("''", "'"),
    });
  }
  flush(sql.length);
  return { operations, statementCount: operations.length };
}

export { extractSqlite };
