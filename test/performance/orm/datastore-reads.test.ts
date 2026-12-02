import assert from 'node:assert/strict';
import test from 'node:test';
import { lint } from '../helpers.js';

const searchClients = {
  'node_modules/@elastic/elasticsearch/index.d.ts': `export class Client {
    get(query: object): Promise<{ next: string }>;
    search(query: object): Promise<{ next: string }>;
    mget(query: object): Promise<object>;
    msearch(query: object): Promise<object>;
  }`,
  'node_modules/@opensearch-project/opensearch/index.d.ts': `export class Client {
    get(query: object): Promise<{ next: string }>;
    search(query: object): Promise<{ next: string }>;
  }`,
};

test('repeated independent search-engine reads use package evidence and suggest matching bulk APIs', () => {
  const source = `import { Client as Elasticsearch } from '@elastic/elasticsearch';
    import { Client as OpenSearch } from '@opensearch-project/opensearch';
    declare const elastic: Elasticsearch, open: OpenSearch;
    declare const memory: { search(input: unknown): unknown[] };
    export async function consume(ids: string[], cursor: string) {
      for (const id of ids) await elastic.get({ id });
      for (const id of ids) await open.search({ query: { term: { id } } });
      for (const id of ids) await elastic.mget({ ids: [id] });
      for (const id of ids) await elastic.msearch({ searches: [{ id }] });
      for (const id of ids) memory.search({ id });
      for (const id of ids) cursor = (await elastic.search({ search_after: [cursor, id] })).next;
    }`;
  const findings = lint(source, searchClients).filter(({ ruleId }) => ruleId === 'orm-query-in-loop');
  assert.deepEqual(
    findings.map(({ line }) => line),
    [6, 7],
  );
  assert.match(findings[0].message, /mget/);
  assert.match(findings[1].message, /msearch/);
});

test('DynamoDB point reads are recognized by SDK client and command types', () => {
  const files = {
    'node_modules/@aws-sdk/client-dynamodb/index.d.ts': `export class DynamoDBClient {
        send(command: object): Promise<{ next: string }>;
      }
      export class GetItemCommand { constructor(value: object); }
      export class BatchGetItemCommand { constructor(value: object); }`,
    'node_modules/@aws-sdk/lib-dynamodb/index.d.ts': `export class DynamoDBDocumentClient {
        send(command: object): Promise<{ next: string }>;
      }
      export class GetCommand { constructor(value: object); }
      export class BatchGetCommand { constructor(value: object); }`,
  };
  const source = `import { DynamoDBClient, GetItemCommand, BatchGetItemCommand } from '@aws-sdk/client-dynamodb';
    import { DynamoDBDocumentClient, GetCommand, BatchGetCommand } from '@aws-sdk/lib-dynamodb';
    declare const low: DynamoDBClient, document: DynamoDBDocumentClient;
    declare const memory: { send(input: unknown): Promise<object> };
    export async function consume(ids: string[], cursor: string) {
      for (const id of ids) await low.send(new GetItemCommand({ Key: { id: { S: id } } }));
      for (const id of ids) await document.send(new GetCommand({ Key: { id } }));
      for (const id of ids) await low.send(new BatchGetItemCommand({ ids: [id] }));
      for (const id of ids) await document.send(new BatchGetCommand({ ids: [id] }));
      for (const id of ids) await memory.send(new GetCommand({ Key: { id } }));
      for (const id of ids) cursor = (await document.send(new GetCommand({ Key: { id, cursor } }))).next;
    }`;
  const findings = lint(source, files).filter(({ ruleId }) => ruleId === 'orm-query-in-loop');
  assert.deepEqual(
    findings.map(({ line }) => line),
    [6, 7],
  );
  assert.ok(findings.every(({ message }) => /BatchGet.*unprocessed keys/.test(message)));
});

test('Elasticsearch request windows identify the uncapped parameter only', () => {
  const source = `import { Client } from '@elastic/elasticsearch';
    declare const elastic: Client;
    declare const memory: { search(value: unknown): unknown[] };
    export async function unbounded(req: any, res: any) {
      res.json(await elastic.search({ size: Math.min(Number(req.query.size), 50), from: Number(req.query.from) }));
    }
    export async function bounded(req: any, res: any) {
      res.json(await elastic.search({ size: Math.min(Number(req.query.size), 50), from: Math.min(Number(req.query.from), 1000) }));
    }
    export async function sizeOnly(req: any, res: any) {
      res.json(await elastic.search({ body: { size: Number(req.query.size) } }));
    }
    export async function cursor(req: any, res: any) {
      res.json(await elastic.search({ search_after: [req.query.cursor] }));
      res.json(memory.search({ from: Number(req.query.from) }));
    }
    export async function spreadPolicy(req: any, res: any) {
      const policy: Record<string, number> = { size: 50 };
      res.json(await elastic.search({ size: Number(req.query.size), ...policy }));
      res.json(await elastic.search({ body: { from: Number(req.query.from), ...{ from: 5 } } }));
      res.json(await elastic.search({ ...policy, size: Number(req.query.size) }));
      res.json(await elastic.search({ size: 50, ...{ size: Number(req.query.size) } }));
      res.json(await elastic.search({ body: { size: Number(req.query.size) }, ...policy }));
    }`;
  const findings = lint(source, searchClients).filter(({ ruleId }) => ruleId === 'unbounded-list-query');
  assert.deepEqual(
    findings.map(({ line }) => line),
    [5, 11, 21, 22],
  );
  assert.match(findings[0].message, /`from`/);
  assert.match(findings[1].message, /`size`/);
});

test('Supabase collection reads distinguish executed queries, bounds and single-row lookups', () => {
  const files = {
    'node_modules/@supabase/supabase-js/index.d.ts': `export class SupabaseClient {
      from(table: string): Query;
    }
    export class Query extends Promise<object> {
      select(columns?: string, options?: { count?: 'exact'; head?: boolean }): Query;
      eq(column: string, value: unknown): Query;
      in(column: string, values: unknown[]): Query;
      limit(count: number): Query;
      range(from: number, to: number): Query;
      single(): Query;
      update(value: object): Query;
    }`,
  };
  const source = `import { SupabaseClient } from '@supabase/supabase-js';
    declare const supabase: SupabaseClient;
    declare const memory: { from(value: unknown): { select(): Promise<object> } };
    export async function loop(ids: number[]) {
      for (const id of ids) await supabase.from('notes').select('id').eq('owner_id', id);
      for (const id of ids) supabase.from('notes').select('id').eq('owner_id', id);
      for (const id of ids) await supabase.from('notes').update({ state: id }).select('id');
      await supabase.from('notes').select('id').in('owner_id', ids).limit(100);
    }
    export async function list(req: any, res: any) {
      res.json(await supabase.from('notes').select('id'));
    }
    export async function paged(req: any, res: any) {
      res.json(await supabase.from('notes').select('id').range(0, 49));
    }
    export async function single(req: any, res: any) {
      res.json(await supabase.from('notes').select('id').eq('id', req.params.id).single());
      res.json(await memory.from('notes').select());
    }
    export async function active(req: any, res: any) {
      res.json(await supabase.from('notes').select('id').in('status', ['active']));
    }
    export async function statusLoop(ids: number[]) {
      for (const id of ids) await supabase.from('notes').select('id').eq('owner_id', id).in('status', ['active']);
    }
    export async function counts(req: any, res: any) {
      res.json(await supabase.from('notes').select('*', { count: 'exact', head: true }));
    }
    export async function rowsWithCount(req: any, res: any) {
      res.json(await supabase.from('notes').select('*', { count: 'exact', head: false }));
    }
    export async function unknownMethod(req: any, res: any) {
      res.json(await supabase.from('notes').select('*', { head: true, ...req.options }));
    }
    export async function aliasOptions(req: any, res: any) {
      const countOnly = { count: 'exact', head: true } as const;
      const rows = { count: 'exact', head: false } as const;
      const changed: { head: boolean } = { head: true };
      changed.head = false;
      res.json(await supabase.from('notes').select('*', countOnly));
      res.json(await supabase.from('notes').select('*', rows));
      res.json(await supabase.from('notes').select('*', changed));
      res.json(supabase.from('notes').select('id'));
    }`;
  const findings = lint(source, files).filter(({ ruleId }) =>
    ['unbounded-list-query', 'orm-query-in-loop'].includes(ruleId),
  );
  assert.deepEqual(
    findings.map(({ line, ruleId }) => [line, ruleId]),
    [
      [5, 'orm-query-in-loop'],
      [11, 'unbounded-list-query'],
      [21, 'unbounded-list-query'],
      [24, 'orm-query-in-loop'],
      [30, 'unbounded-list-query'],
      [33, 'unbounded-list-query'],
      [41, 'unbounded-list-query'],
      [42, 'unbounded-list-query'],
    ],
  );
  assert.match(findings[1].message, /server.*cap/);
});
