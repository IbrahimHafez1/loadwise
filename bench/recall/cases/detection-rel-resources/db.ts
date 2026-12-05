// Pool setup and checkouts. Positives can leave a client checked out or wait forever for one; negatives release in finally or set a timeout.
import pg from 'pg';
import { Pool, type PoolClient } from 'pg';
import mysql from 'mysql2/promise';

export const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 20 }); // expect: pool-without-connection-timeout
export const reportingPool = new pg.Pool({ host: 'reports.internal', database: 'reports' }); // expect: pool-without-connection-timeout
export const safePool = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 }); // clean: pool-without-connection-timeout
const poolOptions = { connectionString: process.env.REPLICA_URL, connectionTimeoutMillis: 3000 };
export const replicaPool = new Pool(poolOptions); // clean: pool-without-connection-timeout
export const mysqlPool = mysql.createPool({ uri: process.env.MYSQL_URL, connectTimeout: 5000 }); // clean: pool-without-connection-timeout

export async function transferFunds(from: string, to: string, cents: number): Promise<void> {
  const client = await safePool.connect(); // expect: db-pool-client-not-released
  await client.query('BEGIN');
  await client.query('UPDATE accounts SET balance = balance - $1 WHERE id = $2', [cents, from]);
  await client.query('UPDATE accounts SET balance = balance + $1 WHERE id = $2', [cents, to]);
  await client.query('COMMIT');
  client.release();
}

export async function countOrders(): Promise<number> {
  const client = await safePool.connect(); // expect: db-pool-client-not-released
  const { rows } = await client.query('SELECT count(*)::int AS total FROM orders');
  return rows[0].total;
}

export async function archiveOrders(before: Date): Promise<void> {
  const client = await safePool.connect(); // clean: db-pool-client-not-released
  try {
    await client.query('BEGIN');
    await client.query('UPDATE orders SET archived = true WHERE created_at < $1', [before]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function withClient<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await safePool.connect(); // clean: db-pool-client-not-released
  try {
    return await work(client);
  } finally {
    client.release();
  }
}

export async function lockedJob(jobId: string): Promise<void> {
  const client = await safePool.connect(); // clean: db-pool-client-not-released
  return client
    .query('SELECT run_job($1)', [jobId])
    .then(() => undefined)
    .finally(() => client.release());
}
