import { products } from './index.js';
import { restockThreshold } from './pricing.js';

const stock = new Map(products.map((product) => [product.sku, 4]));

export function stockFor(sku: string): number {
  const units = stock.get(sku) ?? 0;
  return units < restockThreshold(sku) ? 0 : units;
}
