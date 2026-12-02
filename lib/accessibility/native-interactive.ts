import { elementVisibility, svgAncestorMayHide } from './document-reference-rules.js';
import { labelMayTargetId } from './form-context.js';
import { attributeNamed, staticAttributeText } from './markup.js';
import type { MarkupElement } from './markup.js';
import {
  contentSettingAttributes,
  finding,
  hasAttribute,
  isCertainlyHidden,
  isPossiblyHidden,
  isPresentationalRole,
  maySupplyName,
} from './rule-utilities.js';
import type { ElementRule } from './rules.js';

function isUncertainInteractiveMarkup(element: MarkupElement): boolean {
  return (
    !element.isIntrinsic ||
    element.hasSpreadAttributes ||
    element.isConditional === true ||
    ['iframe', 'slot', 'template'].includes(element.tagName)
  );
}

function isOutsideButtonNamingTree(element: MarkupElement): boolean {
  return (
    staticAttributeText(element, 'inert') !== undefined ||
    staticAttributeText(element, 'popover') !== undefined ||
    (element.tagName === 'dialog' && !hasAttribute(element, 'open'))
  );
}

function hidesDetailsBranch(ancestor: MarkupElement, branch: MarkupElement): boolean {
  if (ancestor.tagName !== 'details' || hasAttribute(ancestor, 'open')) return false;
  if (branch.tagName !== 'summary') return true;
  // A component may render a summary before the first native summary in the source.
  const firstPossibleSummary = ancestor.children.find((child) => !child.isIntrinsic || child.tagName === 'summary');
  return firstPossibleSummary !== branch;
}

const buttonMissingName: ElementRule = (element, context) => {
  const { document, ancestors, includesOtherTemplates, svgVisibility } = context;
  if (element.tagName !== 'button' || !element.hasOnlyElementChildren || includesOtherTemplates) return [];
  if (
    isUncertainInteractiveMarkup(element) ||
    elementVisibility(element, svgVisibility).mayHide ||
    isOutsideButtonNamingTree(element) ||
    isPresentationalRole(element)
  )
    return [];
  if (
    svgAncestorMayHide(ancestors, svgVisibility) ||
    ancestors.some(
      (ancestor, index) =>
        isUncertainInteractiveMarkup(ancestor) ||
        isOutsideButtonNamingTree(ancestor) ||
        hidesDetailsBranch(ancestor, ancestors[index + 1] ?? element) ||
        ancestor.tagName === 'label',
    )
  )
    return [];
  if (['aria-label', 'aria-labelledby', 'title'].some((name) => maySupplyName(element, name))) return [];
  if (['children', 'dangerouslysetinnerhtml', ...contentSettingAttributes].some((name) => hasAttribute(element, name)))
    return [];
  const id = attributeNamed(element, 'id');
  if (id && labelMayTargetId(id, context)) return [];
  if (element.children.some((child) => isUncertainInteractiveMarkup(child) || !isCertainlyHidden(child))) return [];
  return [
    finding(
      document,
      element,
      'a11y-button-missing-name',
      'This button has no accessible name. Add text or a label that describes its action.',
    ),
  ];
};

function hasStaticHref(element: MarkupElement): boolean {
  return element.tagName === 'a' && !!staticAttributeText(element, 'href')?.trim();
}

const nestedInteractive: ElementRule = (element, { document, ancestors, includesOtherTemplates }) => {
  const isButton = element.tagName === 'button';
  if (!isButton && !hasStaticHref(element)) return [];
  if (
    includesOtherTemplates ||
    isUncertainInteractiveMarkup(element) ||
    isPossiblyHidden(element) ||
    ancestors.some((ancestor) => isUncertainInteractiveMarkup(ancestor) || isPossiblyHidden(ancestor))
  )
    return [];
  const outer = ancestors.findLast((ancestor) => (isButton ? hasStaticHref(ancestor) : ancestor.tagName === 'button'));
  if (!outer) return [];
  return [
    {
      ...finding(
        document,
        element,
        'a11y-nested-interactive',
        `A <${element.tagName}> is nested inside a <${outer.tagName}>. Separate the controls so each action has its own focus and activation behavior.`,
      ),
      related: [{ file: document.file, line: outer.line, column: outer.column }],
    },
  ];
};

export { buttonMissingName, nestedInteractive };
