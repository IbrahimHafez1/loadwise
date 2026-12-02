import type { SqlServerControl } from '../sql/sqlserver-control.js';

interface TableIdentity {
  database?: string;
  databaseContext: number;
  schema?: string;
  table: string;
}

interface TransactionStart {
  offset: number;
  name?: string;
}

interface Savepoint {
  offset: number;
  name: string;
}

const databaseUncertain = 'The current database determines whether this is the table created in this migration.';
const schemaUncertain =
  'The session default schema and database collation determine whether this is the table created in this migration.';
const collationUncertain = 'The database collation determines whether these case variants name the same table.';

function knownDifferent(left: string | undefined, right: string | undefined): boolean {
  return left !== undefined && right !== undefined && left.toLowerCase() !== right.toLowerCase();
}

function tableMatch(created: TableIdentity, target: TableIdentity): true | string | undefined {
  if (knownDifferent(created.database, target.database) || knownDifferent(created.schema, target.schema)) return;
  if (created.database !== target.database && (!created.database || !target.database)) return databaseUncertain;
  if (created.schema !== target.schema && (!created.schema || !target.schema)) return schemaUncertain;
  if (created.database !== target.database || created.schema !== target.schema || created.table !== target.table)
    return collationUncertain;
  return true;
}

/** Tracks literal creation evidence within one migration. Runtime execution and collation remain unknown. */
export class SqlServerCreation {
  private database: string | undefined;
  private databaseContext = 0;
  private readonly creations: TableIdentity[] = [];
  private readonly byTable = new Map<string, TableIdentity[]>();
  private transaction: TransactionStart | undefined;
  private depth = 0;
  private readonly savepoints: Savepoint[] = [];

  private identity(value: string): TableIdentity {
    const parts: string[] = JSON.parse(value);
    const [table, schema, database = this.database] = parts.reverse();
    return { table, schema, database, databaseContext: this.databaseContext };
  }

  add(value: string): void {
    const identity = this.identity(value);
    const name = identity.table.toLowerCase();
    const previous = this.byTable.get(name);
    if (previous) previous.push(identity);
    else this.byTable.set(name, [identity]);
    this.creations.push(identity);
  }

  match(value: string): true | string | undefined {
    const target = this.identity(value);
    let possible: string | undefined;
    for (const creation of this.byTable.get(target.table.toLowerCase()) ?? []) {
      // Switching away from the unnamed starting database loses its implicit identities.
      if (creation.database === undefined && creation.databaseContext !== this.databaseContext) continue;
      const found = tableMatch(creation, target);
      if (found === true) return true;
      possible ??= found;
    }
    return possible;
  }

  control(event: SqlServerControl): void {
    switch (event.action) {
      case 'use':
        this.database = event.name;
        this.databaseContext++;
        break;
      case 'unknown-use':
        this.database = undefined;
        this.databaseContext++;
        break;
      case 'begin':
        this.transaction ??= { offset: this.creations.length, name: event.name };
        this.depth++;
        break;
      case 'commit':
        if (this.depth && --this.depth === 0) this.finishTransaction();
        break;
      case 'save':
        if (this.transaction && event.name) this.savepoints.push({ name: event.name, offset: this.creations.length });
        break;
      case 'rollback':
        this.rollback(event.name);
        break;
      case 'unknown-rollback':
        this.rollback();
        break;
    }
  }

  private rollback(name?: string): void {
    const index = name === this.transaction?.name ? -1 : this.savepoints.findLastIndex((mark) => mark.name === name);
    if (index !== -1) {
      this.restore(this.savepoints[index].offset);
      this.savepoints.length = index + 1;
      return;
    }
    this.restore(this.transaction?.offset ?? 0);
    this.finishTransaction();
  }

  private restore(offset: number): void {
    for (const identity of this.creations.splice(offset)) {
      const name = identity.table.toLowerCase();
      const matches = this.byTable.get(name);
      matches?.pop();
      if (!matches?.length) this.byTable.delete(name);
    }
  }

  private finishTransaction(): void {
    this.savepoints.length = 0;
    this.transaction = undefined;
    this.depth = 0;
  }
}
