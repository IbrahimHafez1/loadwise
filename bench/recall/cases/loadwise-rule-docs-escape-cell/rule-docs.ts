// Format a Markdown table cell from plain text.
export const escapeCell = (text: string): string => text.replaceAll('|', '\\|');

export const ruleRow = (rule: string, impact: string, description: string): string =>
  `| ${rule} | ${impact} | ${escapeCell(description)} |`;

export const escapeLabel = (text: string): string => text['replace']('<', '&lt;');

export const escapeCompleteCell = (text: string): string => text.replaceAll('\\', '\\\\').replaceAll('|', '\\|');
