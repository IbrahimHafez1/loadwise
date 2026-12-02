import { valid as validVersion } from 'semver';
import { noteOnce } from '../../shared/reporting/coverage-notes.js';
import type { LockfilePackage } from '../types/lockfile.js';

const publicCargoSources = new Set([
  'registry+https://github.com/rust-lang/crates.io-index',
  'registry+https://index.crates.io/',
  'sparse+https://index.crates.io/',
]);

interface CargoPin {
  line: number;
  name?: string;
  version?: string;
  source?: string;
}

// Cargo emits canonical package tables with quoted identities and an integer format version.
function parseCargoLock(text: string, { filename }: { filename: string }): LockfilePackage[] {
  const pins: CargoPin[] = [];
  let format: number | undefined;
  let pin: CargoPin | undefined;
  for (const [index, textLine] of text.split(/\r?\n/).entries()) {
    const line = textLine.trim();
    if (line.startsWith('[')) {
      pin = line === '[[package]]' ? { line: index + 1 } : undefined;
      if (pin) pins.push(pin);
      continue;
    }
    if (pin) {
      const identity = /^(name|version|source)\s*=\s*"([^"]+)"\s*(?:#.*)?$/.exec(line);
      if (!identity) continue;
      const [, field, value] = identity;
      if (field === 'name' || field === 'version' || field === 'source') pin[field] = value;
    } else if (format === undefined && pins.length === 0) {
      const version = /^version\s*=\s*(\d+)\s*(?:#.*)?$/.exec(line)?.[1];
      if (version !== undefined) format = Number(version);
    }
  }
  if (format !== 3 && format !== 4) {
    throw new Error(`Cargo.lock version ${format ?? 'unknown'} is not supported; use Cargo lockfile version 3 or 4.`);
  }
  const packages = new Map<string, LockfilePackage>();
  let skipped = 0;
  for (const { name, version, source, line } of pins) {
    if (
      !name ||
      !/^[a-z0-9_-]+$/i.test(name) ||
      !version ||
      !validVersion(version) ||
      !source ||
      !publicCargoSources.has(source)
    ) {
      skipped++;
      continue;
    }
    packages.set(`${name}@${version}`, {
      name,
      version,
      ecosystem: 'crates.io',
      line,
      direct: false,
      dev: false,
      productionReachability: 'unknown',
      declarations: [],
    });
  }
  if (skipped) {
    noteOnce(
      `${filename}:cargo-advisory-inputs`,
      `Note: ${skipped} unqueried Cargo identities in ${filename} were local, replaced, non-public or unresolved.`,
    );
  }
  return [...packages.values()];
}

export { parseCargoLock };
