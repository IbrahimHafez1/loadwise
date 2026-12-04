// Objects named like driver clients that no driver import builds.
import { Pool } from './local-pool.js';

const pool = new Pool();
const client = {
  get: async (key: string) => key,
  query: async (text: string) => text,
};
const redis = new Map<string, string>();
const db = (table: string) => ({ where: (filter: object) => ({ first: async () => ({ table, filter }) }) });
const kysely = {
  selectFrom: (table: string) => ({
    selectAll: () => ({ where: () => ({ executeTakeFirst: async () => table }) }),
  }),
};

export async function loadLookAlikes(ids: number[]) {
  for (const id of ids) {
    await pool.query('SELECT id FROM users WHERE id = $1', [id]);
    await client.get(String(id));
    await client.query(String(id));
    redis.get(String(id));
    await db('orders').where({ id }).first();
    await kysely.selectFrom('invoices').selectAll().where().executeTakeFirst();
  }
}
