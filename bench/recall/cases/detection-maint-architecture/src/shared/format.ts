export function formatMoney(amount: number): string {
  return `EGP ${amount.toFixed(2)}`;
}

export function formatPercent(ratio: number): string {
  // clean: unused-export
  return `${Math.round(ratio * 100)}%`;
}

export function formatDate(date: Date): string {
  // expect: unused-export
  return date.toISOString().slice(0, 10);
}
