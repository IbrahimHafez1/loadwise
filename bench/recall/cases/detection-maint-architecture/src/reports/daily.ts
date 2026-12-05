import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path'; // expect: unused-import
import type { Order } from '../orders/order-service.js';
import { formatMoney, formatPercent } from '../shared/format.js'; // expect: unused-import
import type { Product } from '../catalog/products.js'; // expect: unused-import

/**
 * Reads the day's order snapshot.
 * @see {@link readFileSync} for the encoding rules.
 */
export function dailySummary(): { orders: number; revenue: string } {
  const snapshot: Order[] = JSON.parse(readFileSync(join('data', 'orders.json'), 'utf8'));
  const revenue = snapshot.reduce((sum, order) => sum + order.total, 0);
  return { orders: snapshot.length, revenue: formatMoney(revenue) };
}
