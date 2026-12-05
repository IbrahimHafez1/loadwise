// Report builders. Positives repeat linear lookups or loop-invariant serialization; negatives use
// a Set, a fixed small literal, string search or per-item output.
interface Row {
  id: string;
  role: string;
  payload: Record<string, unknown>;
}

export function visibleRows(rows: Row[], allowedIds: string[]) {
  return rows.filter((row) => allowedIds.includes(row.id)); // expect: array-repeated-membership
}

export function unprocessedRows(rows: Row[], processedIds: string[]) {
  const pending: Row[] = [];
  for (const row of rows) {
    if (processedIds.indexOf(row.id) !== -1) continue; // expect: array-repeated-membership
    pending.push(row);
  }
  return pending;
}

export function visibleRowsWithSet(rows: Row[], allowedIds: string[]) {
  const allowed = new Set(allowedIds);
  return rows.filter((row) => allowed.has(row.id)); // clean: array-repeated-membership
}

export function adminRows(rows: Row[]) {
  const adminRoles = ['admin', 'owner'];
  return rows.filter((row) => adminRoles.includes(row.role)); // clean: array-repeated-membership
}

export function errorLines(lines: string[]) {
  return lines.filter((line) => line.includes('ERROR')); // clean: array-repeated-membership
}

export function matchingPayloads(rows: Row[], expected: Record<string, unknown>) {
  return rows.filter((row) => JSON.stringify(row.payload) === JSON.stringify(expected)); // expect: json-stringify-in-loop
}

export function cacheKeys(rows: Row[], filters: Record<string, unknown>) {
  const keys: string[] = [];
  for (const row of rows) {
    const filterKey = JSON.stringify(filters); // expect: json-stringify-in-loop
    keys.push(`${row.id}:${filterKey}`);
  }
  return keys;
}

export function toNdjson(rows: Row[]) {
  return rows.map((row) => JSON.stringify(row)).join('\n'); // clean: json-stringify-in-loop
}

export function writeRows(rows: Row[], write: (line: string) => void) {
  for (const row of rows) {
    write(JSON.stringify(row.payload) + '\n'); // clean: json-stringify-in-loop
  }
}
