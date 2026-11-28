// Pre-fix Loadwise README rule table (scripts/rule-docs.ts, CodeQL on PR #59): a description holding `\|` became `\\|`, which ends the cell.
export const escapeCell = (text: string): string => text.replaceAll('|', '\\|');

export const ruleRow = (rule: string, impact: string, description: string): string =>
  `| ${rule} | ${impact} | ${escapeCell(description)} |`;
