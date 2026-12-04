import knex from 'knex';

const db = knex({ client: 'pg' });

export async function loadOrders(ids: number[]) {
  for (const id of ids) {
    await db('orders').where({ id }).first();
  }
}
