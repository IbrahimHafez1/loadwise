import { Pool } from 'pg';

const pool = new Pool();

export async function loadUsers(ids: string[]) {
  for (const id of ids) {
    await pool.query('SELECT id, name FROM users WHERE id = $1', [id]);
  }
}
