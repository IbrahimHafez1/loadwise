export function checkedTotal(total: number): number {
  if (total < 0) throw new RangeError('negative total');
  return total;
}

export function createResetToken(): string {
  return crypto.randomUUID();
}

export const exampleCount: number = 2;
