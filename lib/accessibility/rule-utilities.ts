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

const contentSettingAttributes: readonly string[] = ['v-html', 'v-text', 'innerhtml', 'textcontent', 'innertext'];

// The element is certainly not shown or read: `hidden` and `aria-hidden="true"` written out. A computed one may be off,
// so it does not count here; isPossiblyHidden is the cautious reading. A style attribute can override `hidden`
// (display:block), so `hidden` alone is not conclusive on an element that has one.
function isCertainlyHidden(element: MarkupElement): boolean {
  const hiddenByAttribute = staticAttributeText(element, 'hidden') !== undefined && !hasAttribute(element, 'style');
  return hiddenByAttribute || isStaticValue(element, 'aria-hidden', 'true');
}

function hasHiddenInlineStyle(element: MarkupElement): boolean {
  const style = staticAttributeText(element, 'style');
  // Compound CSS values can contain semicolons. Only interpret simple literal declarations.
  if (!style || /[^\t\n\f\r a-z0-9_%#:;.,-]/i.test(style)) return false;
  const styleAttributes = element.attributes.filter(({ name }) => /^style(?:$|[.:])/.test(name));
  if (styleAttributes.length !== 1) return false;

  let displayHidden = false;
  let visibilityHidden = false;
  for (const declaration of style.toLowerCase().split(';')) {
    const [property, value, extra] = declaration.split(':');
    if (value === undefined || extra !== undefined || !value.trim()) continue;
    switch (property.trim()) {
      case 'all':
        displayHidden = visibilityHidden = false;
        break;
      case 'display':
        displayHidden = value.trim() === 'none';
        break;
      case 'visibility':
        visibilityHidden = value.trim() === 'hidden';
        break;
    }
  }
  return displayHidden || visibilityHidden;
}

function isPresentationalRole(element: MarkupElement): boolean {
  const role = attributeNamed(element, 'role');
  if (!role) return false;
  if (role.value.kind === 'dynamic') return true;
  return ['presentation', 'none'].includes(role.value.text.trim().toLowerCase());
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
  contentSettingAttributes,
  finding,
  hasAttribute,
  hasHiddenInlineStyle,
  isCertainlyHidden,
  isHiddenFromAssistiveTechnology,
  isPossiblyHidden,
  isPresentationalRole,
  isStaticValue,
  mayPreventTabFocus,
  maySupplyName,
};
