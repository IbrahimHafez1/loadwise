import { priceWithTax } from './tax.js'; // clean: dependency-cycle

const codes: Record<string, number> = { SPRING: 0.1, VIP: 0.2 };

export function applyDiscount(amount: number, code: string): number {
  return amount * (1 - (codes[code] ?? 0));
}

export function discountPreview(amount: number, code: string): string {
  // expect: unused-export
  return `${priceWithTax(amount)} -> ${priceWithTax(applyDiscount(amount, code))}`;
}
