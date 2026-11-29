// Format a Markdown table cell from plain text.
export const escapeCell = (text: string): string => text.replaceAll('|', '\\|');

export const ruleRow = (rule: string, impact: string, description: string): string =>
  `| ${rule} | ${impact} | ${escapeCell(description)} |`;

export const escapeLabel = (text: string): string => text['replace']('<', '&lt;');

export const escapeCompleteCell = (text: string): string => text.replaceAll('\\', '\\\\').replaceAll('|', '\\|');

export function formatWithPreview(cell: string) {
  const preview = cell.replaceAll('\\', '\\\\');
  return [preview, cell.replaceAll('|', '\\|')];
}

export function formatWithShadow(cell: string) {
  {
    let cell = 'preview';
    cell = cell.replaceAll('\\', '\\\\');
  }
  return cell.replaceAll('|', '\\|');
}

export function formatAfterAssignment(cell: string) {
  cell = cell.replaceAll('\\', '\\\\');
  return cell.replaceAll('|', '\\|');
}

export function formatFromDeclarationList(cell: string) {
  let escaped = cell.replaceAll('\\', '\\\\'),
    label = 'row';
  return [label, escaped.replaceAll('|', '\\|')];
}

export function formatFromOverwrittenDeclaration(cell: string) {
  let escaped = cell.replaceAll('\\', '\\\\'),
    label = (escaped = cell);
  return [label, escaped.replaceAll('|', '\\|')];
}

export function formatAfterSelfAssignment(cell: string) {
  cell = cell.replaceAll('\\', '\\\\');
  cell = cell.replaceAll('|', '\\|');
  return cell;
}

export function formatFromOuterBlock(cell: string, show: boolean) {
  let escaped = cell.replaceAll('\\', '\\\\');
  if (show) {
    return escaped.replaceAll('|', '\\|');
  }
}

export function formatAfterConditionWrite(cell: string) {
  let escaped = cell.replaceAll('\\', '\\\\');
  if ((escaped = cell)) {
    return escaped.replaceAll('|', '\\|');
  }
}

export function formatAfterLongChain(cell: string) {
  return cell
    .replaceAll('\\', '\\\\')
    .trim()
    .trim()
    .trim()
    .trim()
    .trim()
    .trim()
    .trim()
    .trim()
    .trim()
    .trim()
    .replaceAll('|', '\\|');
}

export function formatBeforeCommaWrite(cell: string, plain: string) {
  cell = cell.replaceAll('\\', '\\\\');
  cell = (cell.replaceAll('|', '\\|'), (cell = plain));
  return cell;
}

export function formatAfterCommaWrite(cell: string, plain: string) {
  cell = cell.replaceAll('\\', '\\\\');
  cell = ((cell = plain), cell.replaceAll('|', '\\|'));
  return cell;
}

export function formatAfterConditionEscape(cell: string) {
  let escaped = cell;
  if ((escaped = cell.replaceAll('\\', '\\\\'))) {
    return escaped.replaceAll('|', '\\|');
  }
}
