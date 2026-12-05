// Signup and order flows on Express 4. Positives drop a promise; negatives await, chain .catch or mark `void` with a handler.
import express from 'express';
import { Pool } from 'pg';

const pool = new Pool({ connectionTimeoutMillis: 5000 });
const app = express();
app.use(express.json());

const logger = {
  error: (...args: unknown[]) => console.error(...args),
  info: (...args: unknown[]) => console.log(...args),
};

async function sendWelcomeEmail(email: string): Promise<void> {
  await pool.query('INSERT INTO outbox (kind, address) VALUES ($1, $2)', ['welcome', email]);
}

async function recordAudit(userId: string, action: string): Promise<void> {
  await pool.query('INSERT INTO audit (user_id, action) VALUES ($1, $2)', [userId, action]);
}

function formatName(first: string, last: string): string {
  return `${first} ${last}`.trim();
}

export async function registerUser(email: string, first: string, last: string): Promise<string> {
  const { rows } = await pool.query('INSERT INTO users (email, name) VALUES ($1, $2) RETURNING id', [
    email,
    formatName(first, last), // clean: floating-promise
  ]);
  sendWelcomeEmail(email); // expect: floating-promise
  await recordAudit(rows[0].id, 'register'); // clean: floating-promise
  return rows[0].id;
}

export async function closeAccount(userId: string): Promise<void> {
  await pool.query('UPDATE users SET closed = true WHERE id = $1', [userId]);
  recordAudit(userId, 'close').then(() => logger.info('audited', userId)); // expect: floating-promise
  void recordAudit(userId, 'close-notice').catch((error) => logger.error(error)); // clean: floating-promise
}

export async function bulkNotify(emails: string[]): Promise<void> {
  emails.forEach((email) => {
    sendWelcomeEmail(email); // expect: floating-promise
  });
  const pending = emails.map((email) => sendWelcomeEmail(email)); // clean: floating-promise
  await Promise.allSettled(pending);
}

export function scheduleReminder(userId: string): void {
  setTimeout(() => {
    recordAudit(userId, 'reminder').catch((error) => logger.error('reminder failed', error)); // clean: floating-promise
  }, 60_000);
}

export class ReportService {
  async rebuild(reportId: string): Promise<void> {
    await pool.query('REFRESH MATERIALIZED VIEW CONCURRENTLY report_totals');
    this.notifyOwners(reportId); // expect: floating-promise
  }

  async notifyOwners(reportId: string): Promise<void> {
    await pool.query('SELECT pg_notify($1, $2)', ['reports', reportId]);
  }
}

export default app;
