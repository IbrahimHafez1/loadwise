import { Kysely } from 'kysely';

const db = new Kysely<Record<string, never>>({ dialect: undefined as never });

export async function loadInvoices(ids: number[]) {
  for (const id of ids) {
    await db.selectFrom('invoices').selectAll().where('id', '=', id).executeTakeFirst();
  }
}
