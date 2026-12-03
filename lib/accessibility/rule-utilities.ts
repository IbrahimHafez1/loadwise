import type { Finding } from '../shared/types.js';
import { attributeNamed, staticAttributeText } from './markup.js';
import type { MarkupDocument, MarkupElement } from './markup.js';

function finding(
  document: MarkupDocument,
  at: { line: number; column: number },
  ruleId: string,
  message: string,
): Finding {
  return { file: document.file, line: at.line, column: at.column, ruleId, message };
}

function hasAttribute(element: MarkupElement, name: string): boolean {
  return attributeNamed(element, name) !== undefined;
}

function isStaticValue(element: MarkupElement, name: string, expected: string): boolean {
  return staticAttributeText(element, name)?.trim().toLowerCase() === expected;
}

// aria-hidden, even a computed one, takes the element out of what assistive technology reads.
function isHiddenFromAssistiveTechnology(element: MarkupElement): boolean {
  const hidden = attributeNamed(element, 'aria-hidden');
  return hidden !== undefined && (hidden.value.kind === 'dynamic' || hidden.value.text.trim().toLowerCase() === 'true');
}

function isPossiblyHidden(element: MarkupElement): boolean {
  return hasAttribute(element, 'hidden') || isHiddenFromAssistiveTechnology(element);
}

function maySupplyName(element: MarkupElement, name: string): boolean {
  const attribute = attributeNamed(element, name);
  return !!attribute && (attribute.value.kind === 'dynamic' || !!attribute.value.text.trim());
}

// The element is certainly not shown or read: `hidden` and `aria-hidden="true"` written out. A computed one may be off,
// so it does not count here; isPossiblyHidden is the cautious reading.
function isCertainlyHidden(element: MarkupElement): boolean {
  return staticAttributeText(element, 'hidden') !== undefined || isStaticValue(element, 'aria-hidden', 'true');
}

function mayPreventTabFocus(element: MarkupElement): boolean {
  return (
    !element.isIntrinsic ||
    element.hasSpreadAttributes ||
    hasAttribute(element, 'hidden') ||
    hasAttribute(element, 'inert') ||
    hasAttribute(element, 'style') ||
    hasAttribute(element, 'popover') ||
    hasAttribute(element, 'v-show') ||
    element.tagName === 'template' ||
    element.tagName === 'datalist' ||
    element.tagName === 'iframe' ||
    (element.tagName === 'fieldset' && hasAttribute(element, 'disabled')) ||
    (['dialog', 'details'].includes(element.tagName) && staticAttributeText(element, 'open') === undefined)
  );
}

export {
  finding,
  hasAttribute,
  isCertainlyHidden,
  isHiddenFromAssistiveTechnology,
  isPossiblyHidden,
  isStaticValue,
  mayPreventTabFocus,
  maySupplyName,
};
