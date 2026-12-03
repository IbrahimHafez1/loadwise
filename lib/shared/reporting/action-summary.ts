import { printFindings } from '../../performance/cli/finding-text.js';
import { terminalPrinter } from '../system/terminal-safe.js';
import type { ReportEntry } from '../types/report-formats.js';

function actionSummary(entries: readonly ReportEntry[]): string {
  const rows = entries.map(({ pillar, report, coverage }) => {
    const state = coverage?.status ?? (report ? 'complete' : 'unavailable');
    const findings = report?.findings.length ?? '—';
    const skipped = report ? (report.skippedFiles?.length ?? 0) : '—';
    return `| ${pillar} | ${findings} | ${skipped} | ${state} |`;
  });
  return [
    '## Loadwise check',
    '',
    '| Checker | Findings | Skipped files | Coverage |',
    '| --- | ---: | ---: | --- |',
    ...rows,
    '',
  ].join('\n');
}

function actionText(entries: readonly ReportEntry[]): string {
  const lines: string[] = [];
  const print = terminalPrinter((line) => lines.push(line));
  for (const { pillar, report } of entries) {
    if (!report) continue;
    lines.push(`== ${pillar[0].toUpperCase()}${pillar.slice(1)} ==`);
    printFindings(report.findings, undefined, print);
    lines.push(`${report.findings.length} finding(s)`, '');
  }
  return lines.join('\n');
}

export { actionSummary, actionText };
