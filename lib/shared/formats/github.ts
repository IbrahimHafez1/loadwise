import { findingLevel, positivePosition, repositoryFilePath, repositoryPathFor } from './finding-location.js';
import type { Finding, SkippedFile } from '../types.js';
import type { FindingLevel, FormatPillar, ReportEntry, RepositoryPath } from '../types/report-formats.js';

// GitHub workflow commands: the message escapes % and line breaks, and properties also escape : and
// ,.
const commandNames: Record<FindingLevel, string> = { error: 'error', warning: 'warning', note: 'notice' };

function escapeData(text: string) {
  return String(text).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
}

function escapeProperty(text: string) {
  return escapeData(text).replaceAll(':', '%3A').replaceAll(',', '%2C');
}

// Without a file inside the repository, the annotation is left unattached rather than naming a directory.
function annotation(pillar: FormatPillar, repositoryPath: RepositoryPath, finding: Finding) {
  const file = repositoryFilePath(repositoryPath, finding.file);
  const properties = [
    ...(file === undefined
      ? []
      : [
          `file=${escapeProperty(file)}`,
          `line=${positivePosition(finding.line)}`,
          `col=${positivePosition(finding.column)}`,
        ]),
    `title=${escapeProperty(finding.ruleId)}`,
  ];
  return `::${commandNames[findingLevel(pillar, finding)]} ${properties.join(',')}::${escapeData(finding.message)}`;
}

function skippedFileAnnotation(repositoryPath: RepositoryPath, { file, reason }: SkippedFile) {
  const location = repositoryFilePath(repositoryPath, file);
  const properties = [
    ...(location === undefined ? [] : [`file=${escapeProperty(location)}`]),
    `title=${escapeProperty('skipped-file')}`,
  ];
  return `::warning ${properties.join(',')}::${escapeData(reason)}`;
}

// entries: [{ pillar, root, report }] with a null report for a checker that did not run.
function formatGithub(entries: readonly ReportEntry[]): string {
  const lines = entries.flatMap(({ pillar, root, repositoryDirectory, report }: ReportEntry): string[] => {
    if (!report) return [];
    const repositoryPath = repositoryPathFor(root, repositoryDirectory);
    return [
      ...report.findings.map((finding: Finding) => annotation(pillar, repositoryPath, finding)),
      ...(report.skippedFiles ?? []).map((skipped: SkippedFile) => skippedFileAnnotation(repositoryPath, skipped)),
    ];
  });
  return lines.join('\n');
}

export { formatGithub, escapeData, escapeProperty };
