// Server-only CSV export: lodash here runs in Node and never reaches the client bundle.
import _ from 'lodash'; // clean: frontend-barrel-heavy-import

export function toCsv(rows: Record<string, unknown>[]): string {
  const columns = _.uniq(rows.flatMap((row) => Object.keys(row)));
  return [columns.join(','), ...rows.map((row) => columns.map((column) => String(row[column] ?? '')).join(','))].join(
    '\n',
  );
}
