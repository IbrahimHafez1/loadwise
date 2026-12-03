import { findingLevel, repositoryPathFor } from './finding-location.js';
import type { Finding } from '../types.js';
import type { FormatPillar, ReportEntry } from '../types/report-formats.js';

export function escapeMarkup(text: string): string {
  return (
    text
      // XML 1.0 excludes these characters from attributes and text.
      // oxlint-disable-next-line eslint/no-control-regex
      .replaceAll(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/gu, '\uFFFD')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&apos;')
  );
}

function localPath(relative: string): string | undefined {
  if (relative && relative !== '..' && !relative.startsWith('../') && !/^(?:[A-Za-z]:)?\//.test(relative)) {
    return relative;
  }
}

export function reportRows({ pillar, root, repositoryDirectory, report }: ReportEntry) {
  const repositoryPath = repositoryPathFor(root, repositoryDirectory);
  return (report?.findings ?? []).map((finding: Finding) => ({
    finding,
    file: finding.file ? localPath(repositoryPath(finding.file)) : undefined,
    level: findingLevel(pillar, finding),
    pillar,
  }));
}

export interface CoverageNote {
  pillar: FormatPillar;
  reason: string;
  file?: string;
}

export function coverageNotes({ pillar, root, repositoryDirectory, report, coverage }: ReportEntry): CoverageNote[] {
  const notes: CoverageNote[] = [];
  if (coverage?.status === 'not-applicable') {
    notes.push({ pillar, reason: `Not applicable. ${coverage.reason}` });
  } else if (coverage?.status === 'incomplete') {
    notes.push({ pillar, reason: `Incomplete checker run (exit ${coverage.exitCode}).` });
  } else if (!report) {
    notes.push({ pillar, reason: 'Checker report unavailable.' });
  }
  const repositoryPath = repositoryPathFor(root, repositoryDirectory);
  for (const skipped of report?.skippedFiles ?? []) {
    notes.push({ pillar, reason: skipped.reason, file: localPath(repositoryPath(skipped.file)) });
  }
  return notes;
}
