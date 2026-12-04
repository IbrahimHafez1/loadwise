// Changed-lines mode finds the source lines a commit or branch touched.
// It only needs git, so a run with nothing changed returns before TypeScript is loaded.
import { nonJsLanguages } from '../../../polyglot/maintainability/rules.js';
import { overlapsChangedRange, readChangedRanges as readGitChanges } from '../../shared/changed-lines.js';
import type { Finding } from '../../shared/types.js';
import type { ChangedRanges, ChangeSelection, LineRange } from '../../shared/types/changed-lines.js';

const sourceExtensions = ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.mts', '.cts', ...Object.keys(nonJsLanguages)];
const sourcePathspecs = [
  ...sourceExtensions.map((extension) => `:(icase)*${extension}`),
  ':(icase)tsconfig*.json',
  ':(icase)**/tsconfig*.json',
  ':(icase)jsconfig*.json',
  ':(icase)**/jsconfig*.json',
];
const declarationFile = /\.d\.[cm]?ts$/i;
// A file-level finding has no line of its own, so any change to the file counts.
const fileLevelRules = new Set(['file-placement']);

// Returns a map of project-relative source file -> changed line ranges. `since` is a git ref,
// `staged` the index. A moved file stays in the map without lines, because file-placement checks
// where a file lives.
function readChangedRanges(root: string, selection: ChangeSelection): ChangedRanges {
  const changes = readGitChanges(root, selection, { pathspecs: sourcePathspecs, keepUnchangedRenames: true });
  for (const file of changes.keys()) if (declarationFile.test(file)) changes.delete(file);
  return changes;
}

// A function-level finding covers its whole function, so an edit anywhere inside it keeps the
// finding.
function findingLines(finding: Finding): [number, number] {
  const { line, rangeStartLine, rangeEndLine } = finding;
  const start = typeof rangeStartLine === 'number' ? rangeStartLine : undefined;
  const end = typeof rangeEndLine === 'number' ? rangeEndLine : undefined;
  const fallback = typeof line === 'number' ? line : (start ?? end ?? 0);
  const firstLine = Math.min(fallback, start ?? fallback);
  const lastLine = Math.max(fallback, end ?? fallback);
  return [firstLine, lastLine];
}

function filterToChangedLines(findings: Finding[], changes: ReadonlyMap<string, readonly LineRange[]>): Finding[] {
  return findings.filter((finding: Finding) => {
    const ranges = finding.file === undefined ? undefined : changes.get(finding.file);
    if (!ranges) return false;
    if (fileLevelRules.has(finding.ruleId)) return true;
    return overlapsChangedRange(ranges, ...findingLines(finding));
  });
}

export { readChangedRanges, filterToChangedLines };
