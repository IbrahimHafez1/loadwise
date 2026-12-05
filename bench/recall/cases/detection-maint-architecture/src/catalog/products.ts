import { stockFor } from './inventory.js';

export interface Product {
  sku: string;
  title: string;
}

export const products: Product[] = [{ sku: 'p1', title: 'Desk lamp' }];

export function listProducts(): Array<Product & { stock: number }> {
  return products.map((product) => ({ ...product, stock: stockFor(product.sku) }));
}
