// The markup files outside the TypeScript program: .html, .htm, .vue, .svelte and .astro. They are listed under the scanned
// folders with the same exclusions the source pass uses (ignored and build folders, minified and vendored files, the
// config's "ignore" paths, --staged and --changed-since), then read one by one.
import fs from 'node:fs';
import path from 'node:path';
import { isVendoredMinified } from '../shared/analysis/execution-context.js';
import { recordSkippedFile } from '../shared/reporting/coverage-notes.js';
import type { Finding, ScanResult, SkippedFile } from '../shared/types.js';
import { listFrontendCandidateFiles } from './frontend-detect.js';
import { jinjaHtmlFile } from './jinja-template.js';
import { analyzeTemplateFile } from './template-file.js';

const markupFilePattern = /\.(?:html?|vue|svelte|astro)$/i;
const maxTemplateSourceBytes = 1 << 20;

function isMarkupFile(filename: string): boolean {
  return markupFilePattern.test(filename) || jinjaHtmlFile.test(filename);
}

interface MarkupScanInput {
  /** The folders to list markup files in; empty when files are named explicitly. */
  roots: readonly string[];
  /** Markup files named on the command line, read whether or not a scope or ignore rule would list them. */
  explicitFiles: readonly string[];
  /** Whether a listed file is scanned: the config's ignore paths and the changed files. */
  isScanned?: (absoluteFile: string) => boolean;
}

function listedMarkupFiles({ roots, isScanned }: Pick<MarkupScanInput, 'roots' | 'isScanned'>): string[] {
  const files = roots.flatMap((root) =>
    listFrontendCandidateFiles(root)
      .filter((file) => isMarkupFile(file) && !isVendoredMinified(file))
      .map((file) => path.resolve(root, file)),
  );
  return files.filter((absolute) => isScanned?.(absolute) ?? true);
}

function readBoundedTemplateSource(file: string, dialect: 'Astro' | 'Jinja'): string {
  const descriptor = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0));
  try {
    const stat = fs.fstatSync(descriptor);
    if (!stat.isFile()) throw new Error(`${dialect} source is not a regular file`);
    if (stat.size > maxTemplateSourceBytes) throw new RangeError(`${dialect} source exceeds the 1 MiB size limit`);

    // Read at most one byte past the observed size to detect growth without reading an unbounded file.
    const bytes = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const read = fs.readSync(descriptor, bytes, length, bytes.length - length, null);
      if (read === 0) break;
      length += read;
    }
    if (length !== stat.size) throw new Error(`${dialect} source changed size while being read`);
    return bytes.toString('utf8', 0, length);
  } finally {
    fs.closeSync(descriptor);
  }
}

/** The findings of one markup file; a file that cannot be read or analyzed is recorded as skipped instead. */
function findingsOfFile(absolute: string, skippedFiles: SkippedFile[]): Finding[] {
  const file = path.relative(process.cwd(), absolute).split(path.sep).join('/');
  try {
    // The absolute path lets Angular .html templates find their component's sibling .ts file; findings report the path
    // relative to the working directory, as program findings do.
    const dialect =
      path.extname(absolute).toLowerCase() === '.astro' ? 'Astro' : jinjaHtmlFile.test(absolute) ? 'Jinja' : undefined;
    const source = dialect ? readBoundedTemplateSource(absolute, dialect) : fs.readFileSync(absolute, 'utf8');
    const result = analyzeTemplateFile(absolute, source);
    if (result.skipReason) {
      recordSkippedFile(
        skippedFiles,
        { file, reason: result.skipReason },
        `The accessibility analysis of ${file} was skipped (${result.skipReason}).`,
      );
      return [];
    }
    return result.findings.map((finding) => ({ ...finding, file }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    recordSkippedFile(
      skippedFiles,
      { file, reason: message },
      `The accessibility analysis of ${file} failed (${message}). Skipped that file.`,
    );
    return [];
  }
}

/** The accessibility findings of every markup file the input selects, and how many files were read. */
function scanMarkupFiles(input: MarkupScanInput): ScanResult {
  const files = new Set([...input.explicitFiles.map((file) => path.resolve(file)), ...listedMarkupFiles(input)]);
  const skippedFiles: SkippedFile[] = [];
  const findings = [...files].flatMap((file) => findingsOfFile(file, skippedFiles));
  return { scannedFiles: files.size - skippedFiles.length, findings, ...(skippedFiles.length && { skippedFiles }) };
}

export { isMarkupFile, scanMarkupFiles };
