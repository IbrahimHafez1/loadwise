// A small JSON-file store for a CLI. Positives treat any read or parse failure as "empty" and then write the
// file back, wiping it when the JSON was corrupt; negatives only default on ENOENT, or never write back.
import fs from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';

interface Entry {
  id: string;
  at: number;
}

export function appendEntry(file: string, entry: Entry): void {
  let entries: Entry[] = [];
  try {
    entries = JSON.parse(fs.readFileSync(file, 'utf8')); // expect: parse-failure-resets-file
  } catch {}
  fs.writeFileSync(file, JSON.stringify([...entries, entry]));
}

export async function setSetting(file: string, key: string, value: string): Promise<void> {
  let settings: Record<string, string>;
  try {
    settings = JSON.parse(await readFile(file, 'utf8')); // expect: parse-failure-resets-file
  } catch {
    settings = {};
  }
  settings[key] = value;
  await writeFile(file, JSON.stringify(settings, null, 2));
}

function loadCounters(file: string): Record<string, number> {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')); // expect: parse-failure-resets-file
  } catch {
    return {};
  }
}

export function bumpCounter(file: string, name: string): void {
  const counters = loadCounters(file);
  counters[name] = (counters[name] ?? 0) + 1;
  fs.writeFileSync(file, JSON.stringify(counters));
}

export function appendEntrySafely(file: string, entry: Entry): void {
  let entries: Entry[] = [];
  try {
    entries = JSON.parse(fs.readFileSync(file, 'utf8')); // clean: parse-failure-resets-file
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  fs.writeFileSync(file, JSON.stringify([...entries, entry]));
}

export function readEntries(file: string): Entry[] {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')); // clean: parse-failure-resets-file
  } catch {
    return [];
  }
}

export function exportEntries(file: string, target: string): void {
  const entries = readEntries(file);
  fs.writeFileSync(target, JSON.stringify(entries)); // clean: parse-failure-resets-file
}

export function resetEntries(file: string): void {
  fs.writeFileSync(file, '[]'); // clean: parse-failure-resets-file
}
