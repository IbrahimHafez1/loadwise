const TAX_RATE = 0.14;

export function priceWithTax(amount: number): number {
  return Math.round(amount * (1 + TAX_RATE) * 100) / 100;
}

export async function discountedPriceWithTax(amount: number, code: string): Promise<number> {
  // expect: unused-export
  const { applyDiscount } = await import('./discount.js'); // clean: dependency-cycle
  return priceWithTax(applyDiscount(amount, code));
}
