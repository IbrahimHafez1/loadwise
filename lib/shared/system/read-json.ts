import fs from 'node:fs';

/**
 * Reads and parses a UTF-8 JSON file. Editors on Windows may save one with a byte order mark, which
 * `JSON.parse` rejects, so it is dropped first. Throws what `fs.readFileSync` or `JSON.parse` throws;
 * the result is unchecked, like `JSON.parse`.
 */
function parseJsonFile<Parsed = unknown>(filename: string): Parsed {
  return JSON.parse(fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, ''));
}

export { parseJsonFile };
