// Error handling in a billing worker. Positives drop the error and carry on; negatives rethrow, log, report or fall back on purpose.
import { Pool } from 'pg';

const pool = new Pool({ connectionTimeoutMillis: 5000 });
const logger = {
  error: (...args: unknown[]) => console.error(...args),
  warn: (...args: unknown[]) => console.warn(...args),
};

async function chargeCard(customerId: string, cents: number): Promise<string> {
  const { rows } = await pool.query('SELECT charge($1, $2) AS id', [customerId, cents]);
  return rows[0].id;
}

export async function settleInvoice(invoiceId: string, customerId: string, cents: number): Promise<void> {
  try {
    await chargeCard(customerId, cents);
  } catch {} // expect: swallowed-error
  await pool.query('UPDATE invoices SET paid = true WHERE id = $1', [invoiceId]);
}

export async function refund(invoiceId: string): Promise<void> {
  try {
    await pool.query('SELECT refund($1)', [invoiceId]); // expect-next: swallowed-error
  } catch (error) {}
  await pool.query('UPDATE invoices SET refunded = true WHERE id = $1', [invoiceId]);
}

export async function warmCache(): Promise<void> {
  try {
    await pool.query('SELECT warm_cache()'); // clean-next: swallowed-error
  } catch {
    // Best effort: a cold cache only slows the first request.
  }
}

export function syncLedger(invoiceId: string): Promise<void> {
  return pool
    .query('SELECT sync_ledger($1)', [invoiceId])
    .then(() => undefined)
    .catch(() => {}); // expect: swallowed-error
}

export async function retryCharge(customerId: string, cents: number): Promise<string> {
  try {
    return await chargeCard(customerId, cents); // clean-next: swallowed-error
  } catch (error) {
    throw new Error(`Charge failed for ${customerId}`, { cause: error });
  }
}

export async function chargeWithLog(customerId: string, cents: number): Promise<string | undefined> {
  try {
    return await chargeCard(customerId, cents); // clean-next: swallowed-error
  } catch (error) {
    logger.error('charge failed', error);
    return undefined;
  }
}

export function readCurrency(raw: string | undefined): string {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency: raw ?? 'USD' }).resolvedOptions().currency; // clean-next: swallowed-error
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return 'USD';
  }
}

export function loadAuditSink(): Promise<void> {
  return pool
    .query('SELECT 1')
    .then(() => undefined)
    .catch((error) => logger.warn('audit sink offline', error)); // clean: swallowed-error
}
