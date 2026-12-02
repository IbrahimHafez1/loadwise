import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { isRecord } from '../system/is-record.js';
import type { FormatFile } from '../types/fix-presentation.js';
import { lineHunks, splitRows } from './fix-presentation-rows.js';

const biomeConfigNames = ['biome.json', 'biome.jsonc'];
const fileProbeTimeout = 5_000;
const formatterBuffer = 16 * 1024 * 1024;

interface BiomeProject {
  cwd: string;
  binary: string | undefined;
}

function localBiomeBinary(start: string): string | undefined {
  for (let directory = start; ; directory = path.dirname(directory)) {
    const binary = path.join(directory, 'node_modules', '@biomejs', 'biome', 'bin', 'biome');
    if (existsSync(binary)) return binary;
    if (path.dirname(directory) === directory) return;
  }
}

function projectBiome(folder: string): BiomeProject | undefined {
  for (let directory = folder; ; directory = path.dirname(directory)) {
    // Keep the nearest local Prettier when both choices are present in the same package.
    if (existsSync(path.join(directory, 'node_modules', 'prettier', 'package.json'))) return;
    if (biomeConfigNames.some((name) => existsSync(path.join(directory, name))))
      return { cwd: directory, binary: localBiomeBinary(directory) };
    if (path.dirname(directory) === directory) return;
  }
}

function acceptsFile(output: string, status: number | null): boolean {
  if (status !== 0 && status !== 1) return false;
  const result: unknown = JSON.parse(output);
  if (!isRecord(result) || result.command !== 'format' || !isRecord(result.summary)) return false;
  const { changed, unchanged, skipped } = result.summary;
  if (typeof changed !== 'number' || typeof unchanged !== 'number' || changed + unchanged !== 1 || skipped !== 0)
    return false;
  return (
    Array.isArray(result.diagnostics) &&
    result.diagnostics.every((diagnostic: unknown) => isRecord(diagnostic) && diagnostic.category === 'format')
  );
}

function formatBiome({ binary, cwd }: BiomeProject, { file, text, ranges }: FormatFile): string {
  if (!binary || !existsSync(file)) return text;
  const relative = path.relative(cwd, file);
  const run = (args: string[], input?: string) =>
    spawnSync(process.execPath, [binary, 'format', ...args], {
      cwd,
      input,
      encoding: 'utf8',
      windowsHide: true,
      timeout: fileProbeTimeout,
      maxBuffer: formatterBuffer,
    });
  try {
    // Biome ignores files.includes and VCS ignores on stdin. Ask it about the real path first.
    const probe = run(['--reporter=json', '--no-errors-on-unmatched', '--', relative]);
    if (!acceptsFile(probe.stdout, probe.status)) return text;
    const candidate = run([`--stdin-file-path=${relative}`], text);
    if (candidate.status !== 0 || !candidate.stdout) return text;
    const changes = lineHunks(splitRows(text), splitRows(candidate.stdout));
    if (!changes?.every(({ start, end }) => ranges.some(([first, last]) => first <= start && end <= last))) return text;
    return candidate.stdout;
  } catch {
    // Unknown reporter formats or binaries that could not run leave the fix as written.
    return text;
  }
}

export { formatBiome, projectBiome };
