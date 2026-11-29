// Text report for changed-lines mode (also what the git hook prints): one finding, then the exact
// command to act on it.
import { supportsReviewDirective } from './review-directive.js';
import type { Finding } from '../../shared/types.js';
import { printTerminalLine } from '../../shared/system/terminal-safe.js';

function printChangedFindings(findings: Finding[], fixCommand: string): void {
  for (const finding of findings) {
    printTerminalLine(
      `${finding.file}:${finding.line} [${finding.ruleId} #${finding.id}] ${finding.impactLevel}: ${finding.message}`,
    );
    if (finding.fix) printTerminalLine(`  fix:     ${fixCommand} --fix --only ${finding.id}`);
    if (supportsReviewDirective(finding))
      printTerminalLine(`  dismiss: // loadwise-reviewed ${finding.ruleId} -- <reason>`);
  }
  const fixableIds = findings
    .filter((finding: Finding) => finding.fix && !finding.fix.requiresReview)
    .map((finding: Finding) => finding.id);
  if (fixableIds.length > 1) printTerminalLine(`Fix all: ${fixCommand} --fix --only ${fixableIds.join(',')}`);
  if (findings.length) {
    printTerminalLine(
      `${findings.length} new finding(s) in changed lines. Apply fixes, then \`git add\` the files and commit again.`,
    );
  }
}

export { printChangedFindings };
