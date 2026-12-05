// Order API on pg. Positives run one statement per item; negatives batch, page or retry.
import express from 'express';
import { Pool } from 'pg';

const pool = new Pool();
const app = express();

app.get('/orders', async (req, res) => {
  const ids = String(req.query.ids).split(',');
  const orders = [];
  for (const id of ids) {
    const { rows } = await pool.query('SELECT id, total FROM orders WHERE id = $1', [id]); // expect: pg-query-in-loop
    orders.push(rows[0]);
  }
  res.json(orders);
});

app.get('/users/emails', async (_req, res) => {
  const users = await pool.query('SELECT id FROM users ORDER BY id LIMIT 50');
  const emails = await Promise.all(
    users.rows.map((user) => pool.query('SELECT email FROM emails WHERE user_id = $1', [user.id])), // expect: pg-query-in-loop
  );
  res.json(emails.map((result) => result.rows));
});

app.post('/orders/archive', async (req, res) => {
  const orderIds: string[] = req.body.orderIds;
  let index = 0;
  while (index < orderIds.length) {
    await pool.query('UPDATE orders SET archived = true WHERE id = $1', [orderIds[index]]); // expect: pg-query-in-loop
    index++;
  }
  res.sendStatus(204);
});

app.get('/orders/batch', async (req, res) => {
  const ids = String(req.query.ids).split(',');
  const { rows } = await pool.query('SELECT id, total FROM orders WHERE id = ANY($1) LIMIT 100', [ids]); // clean: pg-query-in-loop
  res.json(rows);
});

export async function queryWithRetry(text: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await pool.query(text); // clean: pg-query-in-loop
    } catch (error) {
      if (attempt === 2) throw error;
    }
  }
  throw new Error('unreachable');
}

export async function exportAllOrders(write: (rows: unknown[]) => Promise<void>) {
  let lastId = 0;
  for (;;) {
    const { rows } = await pool.query('SELECT id, total FROM orders WHERE id > $1 ORDER BY id LIMIT 500', [lastId]); // clean: pg-query-in-loop
    if (!rows.length) return;
    await write(rows);
    lastId = rows[rows.length - 1].id;
  }
}
