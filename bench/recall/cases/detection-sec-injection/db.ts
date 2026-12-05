// Shared pools and the repository helpers the routes call. The helpers receive request text from
// routes.ts, so whether each one is injectable depends on how it builds the SQL.
import mysql from 'mysql2/promise';
import { Pool } from 'pg';

export const mysqlPool = mysql.createPool({ host: process.env.DB_HOST, database: 'shop' });
export const pgPool = new Pool();

const SORT_COLUMNS: Record<string, string> = { name: 'name', created: 'created_at' };

export async function findProductsByName(name: string) {
  const [rows] = await mysqlPool.query(`SELECT id, name FROM products WHERE name LIKE '%${name}%'`); // expect: mysql-dynamic-query-text
  return rows;
}

export async function findProductsByCategory(category: string) {
  const [rows] = await mysqlPool.execute('SELECT id, name FROM products WHERE category = ?', [category]); // clean: mysql-dynamic-query-text
  return rows;
}

export async function listProductsSorted(sort: string) {
  const column = SORT_COLUMNS[sort] ?? 'created_at';
  const [rows] = await mysqlPool.query(`SELECT id, name FROM products ORDER BY ${column} LIMIT 50`); // clean: mysql-dynamic-query-text
  return rows;
}

export async function deleteOrder(orderId: string) {
  await mysqlPool.query('DELETE FROM orders WHERE id = ' + orderId); // expect: mysql-dynamic-query-text
}

export async function archiveOrder(orderId: number) {
  const id = Number(orderId);
  if (!Number.isInteger(id)) throw new Error('Invalid order id');
  await mysqlPool.query(`UPDATE orders SET archived = 1 WHERE id = ${id}`); // clean: mysql-dynamic-query-text
}

export async function findCustomerByEmail(email: string) {
  const { rows } = await pgPool.query(`SELECT id FROM customers WHERE email = '${email}'`); // expect: pg-dynamic-query-text
  return rows[0];
}

export async function findCustomerById(customerId: string) {
  const { rows } = await pgPool.query('SELECT id, email FROM customers WHERE id = $1', [customerId]); // clean: pg-dynamic-query-text
  return rows[0];
}

export async function countRows(table: 'customers' | 'orders') {
  const { rows } = await pgPool.query(`SELECT count(*) AS total FROM ${table}`); // clean: pg-dynamic-query-text
  return rows[0].total;
}
