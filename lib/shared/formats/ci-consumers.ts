import { createHash } from 'node:crypto';
import { packageManifest } from '../package-root.js';
import type { ReportEntry } from '../types/report-formats.js';
import { positivePosition } from './finding-location.js';
import { coverageNotes, escapeMarkup, reportRows } from './report-rows.js';

function attribute(text: string): string {
  return escapeMarkup(text).replaceAll('\n', '&#10;').replaceAll('\r', '&#13;').replaceAll('\t', '&#9;');
}

const gitlabSeverity = { low: 'minor', medium: 'major', high: 'critical', critical: 'blocker' };

export function formatGitlab(entries: readonly ReportEntry[]): string {
  const problems = entries.flatMap(reportRows).flatMap(({ finding, file, level, pillar }) => {
    if (!file) return [];
    const line = positivePosition(finding.line);
    const fingerprint =
      finding.id ??
      createHash('sha256')
        .update(JSON.stringify([pillar, file, finding.ruleId, line, finding.message]))
        .digest('hex');
    const severity =
      level === 'note'
        ? 'info'
        : finding.impactLevel
          ? gitlabSeverity[finding.impactLevel]
          : level === 'error'
            ? 'major'
            : 'minor';
    return [
      {
        description: finding.message,
        check_name: finding.ruleId,
        fingerprint,
        severity,
        location: { path: file, lines: { begin: line } },
      },
    ];
  });
  return JSON.stringify(problems, null, 2);
}

const xml = '<?xml version="1.0" encoding="UTF-8"?>';

export function formatJunit(entries: readonly ReportEntry[]): string {
  let caseCount = 0;
  let failureCount = 0;
  const suites = entries.map((entry) => {
    const rows = reportRows(entry);
    const coverage = coverageNotes(entry);
    caseCount += rows.length + coverage.length;
    failureCount += rows.length;
    const failures = rows.map(({ finding, file, level }, index) => {
      const label = `${finding.ruleId} (${file ?? 'project'}:${positivePosition(finding.line)}) #${index + 1}`;
      const location = file ? ` file="${attribute(file)}"` : '';
      return (
        `<testcase classname="loadwise.${entry.pillar}" name="${attribute(label)}"${location}>` +
        `<failure type="${level}">${escapeMarkup(finding.message)}</failure></testcase>`
      );
    });
    const skipped = coverage.map(({ file, reason }, index) => {
      const location = file ? ` file="${attribute(file)}"` : '';
      return (
        `<testcase classname="loadwise.${entry.pillar}" name="Coverage #${index + 1}"${location}>` +
        `<skipped message="${attribute(reason)}"/></testcase>`
      );
    });
    return (
      `<testsuite name="${entry.pillar}" tests="${rows.length + coverage.length}" failures="${rows.length}" skipped="${coverage.length}">` +
      [...failures, ...skipped].join('\n') +
      '</testsuite>'
    );
  });
  return `${xml}\n<testsuites tests="${caseCount}" failures="${failureCount}">\n${suites.join('\n')}\n</testsuites>`;
}

export function formatCheckstyle(entries: readonly ReportEntry[]): string {
  const files = new Map<string, string[]>();
  function add(file: string | undefined, error: string): void {
    if (!file) return;
    const errors = files.get(file) ?? [];
    errors.push(error);
    files.set(file, errors);
  }
  for (const entry of entries) {
    for (const { finding, file, level } of reportRows(entry)) {
      add(
        file,
        `<error line="${positivePosition(finding.line)}" column="${positivePosition(finding.column)}"` +
          ` severity="${level === 'note' ? 'info' : level}" message="${attribute(finding.message)}"` +
          ` source="loadwise.${entry.pillar}.${attribute(finding.ruleId)}"/>`,
      );
    }
    for (const note of coverageNotes(entry)) {
      add(note.file, `<error severity="warning" message="${attribute(note.reason)}" source="loadwise.coverage"/>`);
    }
  }
  const blocks = [...files].map(([file, errors]) => `<file name="${attribute(file)}">\n${errors.join('\n')}\n</file>`);
  return `${xml}\n<checkstyle version="${packageManifest.version}">\n${blocks.join('\n')}\n</checkstyle>`;
}
