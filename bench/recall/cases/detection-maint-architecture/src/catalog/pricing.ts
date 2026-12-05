import { products } from './products.js'; // clean: dependency-cycle

export function restockThreshold(sku: string): number {
  return products.some((product) => product.sku === sku) ? 2 : 0;
}

export function cheapestSku(): string | undefined {
  // expect: unused-export
  return products[0]?.sku;
}
