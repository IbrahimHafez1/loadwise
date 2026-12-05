interface Row {
  id: string;
  total: number;
  createdAt: Date;
}

export function exportOrders(rows: Row[]): string {
  // expect: duplicate-implementation
  const header = 'id,total,created_at';
  const body = rows
    .filter((row) => row.total > 0)
    .map((row) => `${row.id},${row.total.toFixed(2)},${row.createdAt.toISOString()}`);
  return [header, ...body].join('\n');
}

export function exportInvoices(rows: Row[]): string {
  const header = 'id,total,created_at';
  const body = rows
    .filter((row) => row.total > 0)
    .map((row) => `${row.id},${row.total.toFixed(2)},${row.createdAt.toISOString()}`);
  return [header, ...body].join('\n');
}
