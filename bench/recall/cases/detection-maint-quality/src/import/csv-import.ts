export interface ImportResult {
  imported: number;
  skipped: string[];
}

export function importRows(lines: string[], allowedSkus: Set<string>): ImportResult {
  const result: ImportResult = { imported: 0, skipped: [] };
  for (const line of lines) {
    if (line.trim()) {
      const [sku, quantity] = parseCsvLine(line);
      if (allowedSkus.has(sku)) {
        if (Number(quantity) > 0) {
          // expect: deep-control-flow
          result.imported++;
        } else {
          result.skipped.push(sku);
        }
      }
    }
  }
  return result;
}

// Three levels, with an else-if chain that stays at the same depth.
export function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (const char of line) {
    if (char === '"') {
      quoted = !quoted;
    } else if (char === ',' && !quoted) {
      cells.push(current);
      current = '';
    } else if (char === '\\') {
      if (quoted) current += char; // clean: deep-control-flow
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells;
}

export function summarizeImports(batches: string[][]): number[] {
  return batches.map((batch) => {
    let count = 0;
    for (const line of batch) {
      if (line) {
        try {
          if (JSON.parse(line).ok) count++; // clean: deep-control-flow
        } catch {
          count--;
        }
      }
    }
    return count;
  });
}
