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

// Library and template attributes that render a button's text at runtime: PrimeNG `label`, Thymeleaf, AngularJS,
// Knockout and Fluent bindings. A label the rule cannot read is still a label.
const nameSupplyingAttributes: readonly string[] = [
  'label',
  'th:text',
  'th:utext',
  'data-th-text',
  'data-th-utext',
  'ng-bind',
  'ng-bind-html',
  'ng-bind-template',
  'data-ng-bind',
  'data-ng-bind-html',
  'data-ng-bind-template',
  'data-bind',
  'data-l10n-id',
];
// Custom Vue directives (`v-t`, `v-safe-html`), Svelte actions and `data-i18n*` keys can fill the element as well.
const nameSupplyingPrefixes: readonly string[] = ['v-', 'use:', 'data-i18n'];
// The native `translate` attribute only takes these values; anything else is an ngx-translate key.
const nativeTranslateValues: ReadonlySet<string> = new Set(['', 'yes', 'no']);

function mayRenderNameFromAttribute(element: MarkupElement): boolean {
  if (nameSupplyingAttributes.some((name) => maySupplyName(element, name))) return true;
  if (element.attributes.some(({ name }) => nameSupplyingPrefixes.some((prefix) => name.startsWith(prefix))))
    return true;
  const translate = attributeNamed(element, 'translate')?.value;
  return (
    translate !== undefined &&
    (translate.kind === 'dynamic' || !nativeTranslateValues.has(translate.text.trim().toLowerCase()))
  );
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
  if (mayRenderNameFromAttribute(element)) return [];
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
