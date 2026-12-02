import { staticAttributeText, walkElements } from './markup.js';
import type { MarkupElement } from './markup.js';
import { finding, hasAttribute, isPossiblyHidden } from './rule-utilities.js';
import type { ElementRule } from './rules.js';

const tableSections: ReadonlySet<string> = new Set(['thead', 'tbody', 'tfoot']);
const minimumDataTableRows = 2;
const minimumDataTableColumns = 2;

function uncertainTableMarkup(element: MarkupElement): boolean {
  return (
    !element.isIntrinsic ||
    element.hasSpreadAttributes ||
    element.isConditional === true ||
    ['iframe', 'slot', 'template'].includes(element.tagName)
  );
}

const dataTableMissingHeaders: ElementRule = (table, { document, ancestors, includesOtherTemplates, isStaticHtml }) => {
  if (table.tagName !== 'table' || !isStaticHtml || includesOtherTemplates) return [];
  if (
    ['role', 'aria-labelledby', 'aria-describedby'].some((name) => hasAttribute(table, name)) ||
    ancestors.some(
      (ancestor) => ancestor.tagName === 'table' || uncertainTableMarkup(ancestor) || isPossiblyHidden(ancestor),
    )
  )
    return [];
  for (const element of walkElements([table])) {
    if (
      uncertainTableMarkup(element) ||
      isPossiblyHidden(element) ||
      (element !== table && element.tagName === 'table')
    )
      return [];
  }

  const captions = table.children.filter((child) => child.tagName === 'caption');
  if (captions.length > 1 || (!staticAttributeText(table, 'aria-label')?.trim() && !captions[0]?.staticText?.trim()))
    return [];
  const rows = table.children.flatMap((child) => {
    if (child.tagName === 'caption') return [];
    return tableSections.has(child.tagName) ? child.children : [child];
  });
  const width = rows[0]?.children.length ?? 0;
  if (rows.length < minimumDataTableRows || width < minimumDataTableColumns) return [];
  for (const row of rows) {
    if (row.tagName !== 'tr' || row.children.length !== width) return [];
    if (
      row.children.some(
        (cell) =>
          cell.tagName !== 'td' || ['headers', 'colspan', 'rowspan', 'role'].some((name) => hasAttribute(cell, name)),
      )
    )
      return [];
  }
  return [
    finding(
      document,
      table,
      'a11y-data-table-missing-headers',
      'This named data table has no header cells. Review which cells describe rows or columns and associate them with the data.',
    ),
  ];
};

export { dataTableMissingHeaders };
