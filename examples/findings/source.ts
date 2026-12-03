export function checkedTotal(total: number): number {
  if (total < 0) throw 'negative total';
  return total;
}

export function createResetToken(): string {
  return Math.random().toString(36).slice(2);
}

// @ts-expect-error
export const exampleCount: number = '2';
