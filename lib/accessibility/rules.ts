// The accessibility rules over the shared element model; see markup.ts. Every rule favours silence: a spread, a dynamic
// value or a component may supply what the source does not show.
import path from 'node:path';
import { testPathKind, workspaceScopedPath } from '../shared/analysis/execution-context.js';
import type { Finding } from '../shared/types.js';
import { closestAttributeName, closestRoleName, validAttributeNames, validRoleNames } from './aria-tables.js';
import { attributeNamed, serverTemplateMarker, staticAttributeText, walkElements } from './markup.js';
import type { MarkupAttribute, MarkupDocument, MarkupElement } from './markup.js';

import { formAndLabelTargets, formMayDisableAutocomplete } from './form-context.js';
import type { FormContext } from './form-context.js';

interface RuleContext extends FormContext {
  document: MarkupDocument;
  /** A server template can pull its labels from an include, a parent layout or a partial the file does not show. */
  includesOtherTemplates: boolean;
  documentIds?: ReadonlyMap<string, readonly MarkupElement[]>;
}

type ElementRule = (element: MarkupElement, context: RuleContext) => Finding[];

// Elements with no built-in keyboard behaviour; a click handler on one needs a role and a key handler.
const nonInteractiveTags: ReadonlySet<string> = new Set([
  'div',
  'span',
  'p',
  'li',
  'ul',
  'ol',
  'section',
  'article',
  'header',
  'footer',
  'main',
  'nav',
  'aside',
  'td',
  'tr',
  'img',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
]);
const keyHandlerNames = ['onkeydown', 'onkeyup', 'onkeypress'];
const unlabelledInputTypes: ReadonlySet<string> = new Set(['hidden', 'submit', 'button', 'reset', 'image']);
const labelledControlTags: ReadonlySet<string> = new Set(['input', 'select', 'textarea']);
const minimumZoomLimit = 2;
const plainHtmlFile = /\.html?$/i;
// "Learn more" and "more info" usually end a sentence whose words give the link its context, so they stay unreported.
const genericLinkTexts: ReadonlySet<string> = new Set([
  'click here',
  'click',
  'tap here',
  'here',
  'read more',
  'more',
  'link',
  'this link',
]);
// Attributes that put other content into a link than the literal text the source shows.
const contentSettingAttributes: readonly string[] = ['v-html', 'v-text', 'innerhtml', 'textcontent', 'innertext'];
const personalDataNames: ReadonlySet<string> = new Set([
  'email',
  'emailaddress',
  'phone',
  'phonenumber',
  'tel',
  'telephone',
  'givenname',
  'familyname',
  'firstname',
  'lastname',
  'streetaddress',
  'addressline1',
  'addressline2',
  'postalcode',
  'zip',
  'zipcode',
]);
const creditCardName = /^cc-/;
const personalDataInputTypes: ReadonlySet<string> = new Set(['email', 'tel']);
const textLikeInputTypes: ReadonlySet<string> = new Set(['', 'text', 'email', 'tel']);
const headingTag = /^h([1-6])$/;
const headingAriaLevel = /^[1-6]$/;
// A link needs a destination to be a link; an `<a id>` or `<a name>` is an anchor target, not something users browse.
const linkDestinationAttributes: readonly string[] = ['href', 'routerlink', 'to'];
// Text after the last word that does not change what the link says: "Read more?" and "click here!" are generic too.
const linkTextTrailingPunctuation = /[\s.,;:!?>→»…-]+$/g;
// A branch of a Svelte `{#if}` / `{#await}` or an Angular `@if` renders instead of its sibling branch, which the element
// model does not show, so headings in such a file are not compared.
const exclusiveBranchMarker = /\{:(?:else|then|catch)\b|\}\s*@else\b/;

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

// The element is certainly not shown or read: `hidden` and `aria-hidden="true"` written out. A computed one may be off,
// so it does not count here; isPossiblyHidden is the cautious reading.
function isCertainlyHidden(element: MarkupElement): boolean {
  return staticAttributeText(element, 'hidden') !== undefined || isStaticValue(element, 'aria-hidden', 'true');
}

const tabbableControls = new Set(['button', 'select', 'textarea', 'input']);

function isKnownTabStop(element: MarkupElement): boolean {
  const tabindex = attributeNamed(element, 'tabindex');
  if (tabindex && (tabindex.value.kind !== 'static' || !/^\+?\d+$/.test(tabindex.value.text.trim()))) return false;
  if (nonInteractiveTags.has(element.tagName)) return tabindex !== undefined;
  if (element.tagName === 'a') return tabindex !== undefined || staticAttributeText(element, 'href') !== undefined;
  if (!tabbableControls.has(element.tagName) || hasAttribute(element, 'disabled')) return false;
  if (element.tagName !== 'input') return true;
  const type = attributeNamed(element, 'type');
  return !type || (type.value.kind === 'static' && !['hidden', 'radio'].includes(type.value.text.trim().toLowerCase()));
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

function hasStaticAriaHidden(element: MarkupElement): boolean {
  return isStaticValue(element, 'aria-hidden', 'true');
}

function ariaHiddenFocus(element: MarkupElement, { document, ancestors }: RuleContext): Finding[] {
  if (!isKnownTabStop(element) || mayPreventTabFocus(element)) return [];
  if (!hasStaticAriaHidden(element) && !ancestors.some(hasStaticAriaHidden)) return [];
  if (ancestors.some(mayPreventTabFocus)) return [];
  return [
    finding(
      document,
      element,
      'a11y-aria-hidden-focus',
      'Keyboard users can tab to this control while aria-hidden removes it from the accessibility tree. Keep an interactive control exposed, or make hidden content inert.',
    ),
  ];
}

function isPossiblyHidden(element: MarkupElement): boolean {
  return hasAttribute(element, 'hidden') || isHiddenFromAssistiveTechnology(element);
}

function hasAccessibleNameAttribute(element: MarkupElement): boolean {
  return hasAttribute(element, 'aria-label') || hasAttribute(element, 'aria-labelledby');
}

function isPresentationalRole(element: MarkupElement): boolean {
  const role = attributeNamed(element, 'role');
  if (!role) return false;
  if (role.value.kind === 'dynamic') return true;
  return ['presentation', 'none'].includes(role.value.text.trim().toLowerCase());
}

function isImageWithoutAlt(element: MarkupElement): boolean {
  if (element.tagName === 'input' && isStaticValue(element, 'type', 'image')) {
    const alt = attributeNamed(element, 'alt');
    return !alt || (alt.value.kind === 'static' && !alt.value.text.trim());
  }
  const isLinkedArea = element.tagName === 'area' && hasAttribute(element, 'href');
  return (element.tagName === 'img' || isLinkedArea) && !hasAttribute(element, 'alt');
}

function maySupplyName(element: MarkupElement, name: string): boolean {
  const attribute = attributeNamed(element, name);
  return !!attribute && (attribute.value.kind === 'dynamic' || !!attribute.value.text.trim());
}

const imgMissingAlt: ElementRule = (element, { document, ancestors, labelledIds, hasDynamicLabelFor }) => {
  if (!element.isIntrinsic || element.hasSpreadAttributes || !isImageWithoutAlt(element)) return [];
  if (isHiddenFromAssistiveTechnology(element)) return [];
  if (element.tagName === 'input') {
    if (hasAttribute(element, 'hidden') || ancestors.some(isPossiblyHidden)) return [];
    const id = attributeNamed(element, 'id');
    if (
      ['aria-label', 'aria-labelledby', 'title'].some((name) => maySupplyName(element, name)) ||
      ancestors.some((ancestor) => !ancestor.isIntrinsic || ancestor.tagName === 'label') ||
      (id && (hasDynamicLabelFor || id.value.kind === 'dynamic' || labelledIds.has(id.value.text)))
    )
      return [];
    return [
      finding(
        document,
        element,
        'a11y-img-missing-alt',
        '<input type="image"> has no action name. Add alt text that describes what submitting the button does, such as alt="Search".',
      ),
    ];
  }
  if (hasAccessibleNameAttribute(element) || isPresentationalRole(element)) return [];
  const message =
    element.tagName === 'area'
      ? 'This image-map link has no alternative text. Add alt text that describes its destination.'
      : '<img> has no alt attribute, so screen readers announce its file name or nothing. Add alt text that says what it shows, or alt="" when it is purely decorative.';
  return [finding(document, element, 'a11y-img-missing-alt', message)];
};

// Only a button with its own click handler that the source shows inside a form (or tied to one by its form attribute)
// is reported: outside a form the default submit type does nothing, and a typeless button without a handler is usually
// the form's submit button on purpose.
const buttonMissingType: ElementRule = (element, { document, ancestors }) => {
  if (element.tagName !== 'button' || !element.isIntrinsic || element.hasSpreadAttributes) return [];
  if (hasAttribute(element, 'type') || !hasAttribute(element, 'onclick')) return [];
  // A computed `disabled` may be false, so only a written one means the button cannot be clicked.
  if (staticAttributeText(element, 'disabled') !== undefined) return [];
  const isInForm = hasAttribute(element, 'form') || ancestors.some((ancestor) => ancestor.tagName === 'form');
  if (!isInForm) return [];
  return [
    finding(
      document,
      element,
      'a11y-button-missing-type',
      'This <button> has a click handler but no type, so a click also submits its form. Add type="button" when the handler is all it should do, or type="submit" when it should submit.',
    ),
  ];
};

const clickableNonInteractive: ElementRule = (element, { document, ancestors }) => {
  if (!element.isIntrinsic || !nonInteractiveTags.has(element.tagName) || element.hasSpreadAttributes) return [];
  if (!hasAttribute(element, 'onclick') || isPossiblyHidden(element)) return [];
  const role = attributeNamed(element, 'role');
  const hasKeyHandler = keyHandlerNames.some((name) => hasAttribute(element, name));
  if (role) {
    if (!isStaticValue(element, 'role', 'button')) return [];
    if (
      ancestors.some((ancestor) => !ancestor.isIntrinsic || ancestor.hasSpreadAttributes || isPossiblyHidden(ancestor))
    )
      return [];
    const focus = attributeNamed(element, 'tabindex');
    if (focus?.value.kind === 'dynamic' || hasAttribute(element, 'contenteditable')) return [];
    const hasTabStop = focus?.value.kind === 'static' && /^\+?\d+$/.test(focus.value.text.trim());
    // A negative tabindex may be intentional for a roving focus pattern.
    if (focus?.value.kind === 'static' && /^-\d+$/.test(focus.value.text.trim())) return [];
    if (hasTabStop && hasKeyHandler) return [];
    const missing = [!hasTabStop && 'a Tab stop', !hasKeyHandler && 'a keyboard activation handler']
      .filter(Boolean)
      .join(' and ');
    return [
      finding(
        document,
        element,
        'a11y-clickable-non-interactive',
        `This custom button has a click handler, but its markup does not show ${missing}. Check for delegated handling. Prefer a native button, or support focus and activation with Enter and Space.`,
      ),
    ];
  }
  if (hasKeyHandler) return [];
  return [
    finding(
      document,
      element,
      'a11y-clickable-non-interactive',
      `A click handler on <${element.tagName}> cannot be reached or activated with a keyboard or announced by a screen reader. Use a <button>, or add a role, tabIndex and a key handler.`,
    ),
  ];
};

function invalidAttributeFinding(document: MarkupDocument, attribute: MarkupAttribute): Finding {
  const suggestion = closestAttributeName(attribute.name);
  const hint = suggestion ? ` Did you mean "${suggestion}"?` : '';
  return finding(
    document,
    attribute,
    'a11y-invalid-aria',
    `"${attribute.name}" is not a WAI-ARIA attribute, so assistive technology ignores it.${hint}`,
  );
}

function invalidRoleFinding(document: MarkupDocument, attribute: MarkupAttribute, role: string): Finding {
  const suggestion = closestRoleName(role.toLowerCase());
  const hint = suggestion ? ` Did you mean "${suggestion}"?` : '';
  return finding(
    document,
    attribute,
    'a11y-invalid-aria',
    `"${role}" is not a WAI-ARIA role, so assistive technology ignores it.${hint}`,
  );
}

// A role attribute is a fallback list, so it only fails when no token in it is a real role.
function invalidRoleToken(attribute: MarkupAttribute): string | undefined {
  if (attribute.value.kind !== 'static') return;
  const tokens = attribute.value.text.split(/\s+/).filter(Boolean);
  if (tokens.some((token) => validRoleNames.has(token.toLowerCase()))) return;
  return tokens[0];
}

const invalidAria: ElementRule = (element, { document }) => {
  if (!element.isIntrinsic) return [];
  const findings: Finding[] = [];
  for (const attribute of element.attributes) {
    if (attribute.name.startsWith('aria-') && !validAttributeNames.has(attribute.name)) {
      findings.push(invalidAttributeFinding(document, attribute));
    }
    if (attribute.name !== 'role') continue;
    const invalidRole = invalidRoleToken(attribute);
    if (invalidRole !== undefined) findings.push(invalidRoleFinding(document, attribute, invalidRole));
  }
  return findings;
};

function needsFormLabel(element: MarkupElement): boolean {
  if (!element.isIntrinsic || !labelledControlTags.has(element.tagName)) return false;
  if (element.tagName !== 'input') return true;
  const type = attributeNamed(element, 'type');
  if (!type) return true;
  // A computed type could be hidden or a button, so it stays unreported.
  return type.value.kind === 'static' && !unlabelledInputTypes.has(type.value.text.trim().toLowerCase());
}

// A control with an id in a document that labels nothing by id is usually labelled by a parent component or another
// file; only when the document does label controls by id is a control it skips reported.
function hasLabelFromContext(element: MarkupElement, { ancestors, labelledIds }: RuleContext): boolean {
  // A control in a `<slot>`'s fallback content is labelled by whichever parent fills or wraps the slot.
  if (
    ancestors.some((ancestor) => !ancestor.isIntrinsic || ancestor.tagName === 'label' || ancestor.tagName === 'slot')
  )
    return true;
  const id = attributeNamed(element, 'id');
  if (!id) return false;
  return id.value.kind === 'dynamic' || labelledIds.size === 0 || labelledIds.has(id.value.text);
}

const missingFormLabel: ElementRule = (element, context) => {
  if (!needsFormLabel(element) || element.hasSpreadAttributes || context.hasDynamicLabelFor) return [];
  // A control the user and assistive technology never reach needs no label: a honeypot, a file input behind a button.
  if (hasAttribute(element, 'hidden') || isHiddenFromAssistiveTechnology(element) || isPresentationalRole(element))
    return [];
  if (context.includesOtherTemplates) return [];
  if (hasAccessibleNameAttribute(element) || hasAttribute(element, 'title')) return [];
  if (hasLabelFromContext(element, context)) return [];
  return [
    finding(
      context.document,
      element,
      'a11y-missing-form-label',
      `<${element.tagName}> has no label, so screen readers announce it without saying what to enter. Wrap it in a <label>, point a <label for> at its id, or add aria-label.`,
    ),
  ];
};

const htmlMissingLang: ElementRule = (element, { document }) => {
  if (element.tagName !== 'html' || !element.isIntrinsic || element.hasSpreadAttributes) return [];
  if (staticAttributeText(element, 'lang')?.trim() === '' || !hasAttribute(element, 'lang')) {
    const result = finding(
      document,
      element,
      'a11y-html-missing-lang',
      'The <html> element has no lang, so screen readers guess the language and may read the page with the wrong pronunciation. Add lang with the page language, such as lang="en".',
    );
    if (plainHtmlFile.test(document.file)) {
      const scopedPath = path.isAbsolute(document.file)
        ? workspaceScopedPath(document.file)
        : document.file.replaceAll('\\', '/');
      const kind = testPathKind(scopedPath);
      if (kind === 'fixture' && /(?:^|\/)(?:tests?|__tests__|specs?)\//i.test(scopedPath))
        result.contextualReason = 'HTML fixture for tests; verify whether this document is served to users.';
      else if (
        kind === 'test-directory' &&
        /<td\s[^>]*\bdata-t=/i.test(document.text) &&
        /<title>SheetJS Table Export<\/title>/i.test(document.text)
      )
        result.contextualReason = 'Spreadsheet data exported as an HTML table for a test.';
    }
    return [result];
  }
  return [];
};

const iframeMissingTitle: ElementRule = (element, { document }) => {
  if (element.tagName !== 'iframe' || !element.isIntrinsic || element.hasSpreadAttributes) return [];
  const title = attributeNamed(element, 'title');
  if (
    title?.value.kind === 'dynamic' ||
    Boolean(title?.value.text.trim()) ||
    hasAccessibleNameAttribute(element) ||
    isHiddenFromAssistiveTechnology(element)
  ) {
    return [];
  }
  return [
    finding(
      document,
      element,
      'a11y-iframe-missing-title',
      'This <iframe> has no title, so screen readers cannot tell users what it contains. Add a title that describes the embedded content.',
    ),
  ];
};

const positiveTabindex: ElementRule = (element, { document }) => {
  const tabindex = attributeNamed(element, 'tabindex');
  if (!element.isIntrinsic || tabindex?.value.kind !== 'static') return [];
  const text = tabindex.value.text.trim();
  if (!/^\+?\d+$/.test(text) || Number.parseInt(text, 10) <= 0) return [];
  return [
    finding(
      document,
      tabindex,
      'a11y-positive-tabindex',
      `tabindex="${text}" moves this element ahead of the natural keyboard order, so Tab jumps around the page. Use tabIndex 0 or -1 and order the elements in the markup instead.`,
    ),
  ];
};

function viewportDirectives(content: string): Map<string, string> {
  const directives = new Map<string, string>();
  for (const part of content.split(/[,;]/)) {
    const [key, ...rest] = part.split('=');
    if (rest.length) directives.set(key.trim().toLowerCase(), rest.join('=').trim().toLowerCase());
  }
  return directives;
}

function zoomRestriction(directives: ReadonlyMap<string, string>): string | undefined {
  const userScalable = directives.get('user-scalable');
  if (userScalable === 'no' || userScalable === '0' || userScalable === 'false') return `user-scalable=${userScalable}`;
  const maximumScaleText = directives.get('maximum-scale');
  const maximumScale = maximumScaleText === undefined ? Number.NaN : Number.parseFloat(maximumScaleText);
  if (maximumScale < minimumZoomLimit) return `maximum-scale=${maximumScaleText}`;
  return undefined;
}

const viewportZoomDisabled: ElementRule = (element, { document }) => {
  if (element.tagName !== 'meta' || !element.isIntrinsic || !isStaticValue(element, 'name', 'viewport')) return [];
  const content = staticAttributeText(element, 'content');
  const restriction = content === undefined ? undefined : zoomRestriction(viewportDirectives(content));
  if (!restriction) return [];
  return [
    finding(
      document,
      element,
      'a11y-viewport-zoom-disabled',
      `The viewport meta tag sets ${restriction}, which can limit pinch zoom in the document where it is rendered. Remove it, or allow a maximum-scale of at least 2.`,
    ),
  ];
};

function normalizedLinkText(text: string): string {
  return text.replaceAll(/\s+/g, ' ').trim().toLowerCase().replaceAll(linkTextTrailingPunctuation, '');
}

const linkTextNotDescriptive: ElementRule = (element, { document, ancestors }) => {
  if (element.tagName !== 'a' || !element.isIntrinsic || element.hasSpreadAttributes) return [];
  if (element.staticText === undefined || hasAccessibleNameAttribute(element)) return [];
  if (contentSettingAttributes.some((name) => hasAttribute(element, name))) return [];
  if (!linkDestinationAttributes.some((name) => hasAttribute(element, name))) return [];
  if (isPossiblyHidden(element) || ancestors.some(isPossiblyHidden)) return [];
  const text = normalizedLinkText(element.staticText);
  if (!genericLinkTexts.has(text)) return [];
  return [
    finding(
      document,
      element,
      'a11y-link-text-not-descriptive',
      `The link text "${text}" says nothing about where the link goes, and screen reader users often browse a list of links out of context. Use text that names the destination, or add an aria-label.`,
    ),
  ];
};

// HTML boolean attributes are on by being present. The JSX translator omits falsy literal autoplay props and keeps
// computed values dynamic, so only statically enabled autoplay is reported.
function isSwitchedOn(element: MarkupElement, name: string): boolean {
  return staticAttributeText(element, name) !== undefined;
}

const mediaAutoplay: ElementRule = (element, { document, ancestors }) => {
  if (!element.isIntrinsic || (element.tagName !== 'video' && element.tagName !== 'audio')) return [];
  if (element.hasSpreadAttributes || !isSwitchedOn(element, 'autoplay') || hasAttribute(element, 'muted')) return [];
  // Visible controls let the user pause it, and a player opened on request starts on purpose. Controls on a media
  // element that is hidden are not there to use.
  const hasUsableControls =
    hasAttribute(element, 'controls') && !isCertainlyHidden(element) && !ancestors.some(isCertainlyHidden);
  if (hasUsableControls) return [];
  return [
    finding(
      document,
      element,
      'a11y-media-autoplay',
      `This <${element.tagName}> starts playing on its own with sound, which talks over screen readers and cannot be stopped easily. Remove autoplay, or add muted or visible controls.`,
    ),
  ];
};

// `cc-number` keeps its hyphen; every other name is compared without separators so `given_name` and `givenName` match.
function isPersonalDataName(rawName: string | undefined): boolean {
  const name = (rawName ?? '').trim().toLowerCase();
  if (creditCardName.test(name)) return true;
  return personalDataNames.has(name.replaceAll(/[_\s-]/g, ''));
}

// A `name` that says nothing about the data must not hide an `id` that does, so either one may match.
function hasPersonalDataName(element: MarkupElement): boolean {
  return (
    isPersonalDataName(staticAttributeText(element, 'name')) || isPersonalDataName(staticAttributeText(element, 'id'))
  );
}

// A blank value is an empty field to fill in; a computed value may hold existing data.
function hasExistingValue(element: MarkupElement): boolean {
  return ['value', 'defaultvalue'].some((name) => {
    const attribute = attributeNamed(element, name);
    return attribute !== undefined && (attribute.value.kind === 'dynamic' || attribute.value.text.trim() !== '');
  });
}

function isPersonalDataInput(element: MarkupElement): boolean {
  const type = attributeNamed(element, 'type');
  if (type?.value.kind === 'dynamic') return false;
  const typeText = type?.value.kind === 'static' ? type.value.text.trim().toLowerCase() : '';
  if (personalDataInputTypes.has(typeText)) return true;
  if (!textLikeInputTypes.has(typeText)) return false;
  return hasPersonalDataName(element);
}

const inputMissingAutocomplete: ElementRule = (element, context) => {
  if (element.tagName !== 'input' || !element.isIntrinsic || element.hasSpreadAttributes) return [];
  const autocomplete = attributeNamed(element, 'autocomplete');
  if (autocomplete?.value.kind === 'dynamic' || autocomplete?.value.text.trim() || hasAttribute(element, 'hidden'))
    return [];
  if (hasAttribute(element, 'disabled') || hasAttribute(element, 'readonly')) return [];
  // A field that already holds a value edits existing data, such as a settings or admin form, not the visitor's own details.
  if (hasExistingValue(element)) return [];
  if (!isPersonalDataInput(element) || formMayDisableAutocomplete(element, context)) return [];
  return [
    finding(
      context.document,
      element,
      'a11y-input-missing-autocomplete',
      'This input asks for personal data but has no autocomplete, so browsers and assistive technology cannot fill it in for people who find typing hard. Add autocomplete with the matching token, such as autocomplete="email".',
    ),
  ];
};

function isUncertainMarkup(element: MarkupElement): boolean {
  return (
    !element.isIntrinsic ||
    element.hasSpreadAttributes ||
    element.isConditional === true ||
    element.tagName === 'template'
  );
}

// The tokenizer keeps attribute source text, including numeric and named HTML references.
const possibleCharacterReference = /&(?:#(?:x[\da-f]|\d)|[a-z])/i;

const svgImageMissingName: ElementRule = (element, { document, ancestors, documentIds }) => {
  if (element.tagName !== 'svg' || isUncertainMarkup(element) || !isStaticValue(element, 'role', 'img')) return [];
  if (
    isPossiblyHidden(element) ||
    ancestors.some((ancestor) => isUncertainMarkup(ancestor) || isPossiblyHidden(ancestor))
  )
    return [];
  if (maySupplyName(element, 'aria-label')) return [];
  const reference = attributeNamed(element, 'aria-labelledby');
  if (
    reference?.value.kind === 'dynamic' ||
    (reference &&
      idRefTokens(reference.value.text).some(
        (token) => !documentIds || possibleCharacterReference.test(token) || documentIds.get(token)?.length === 1,
      )) ||
    element.children.some(
      (child) => child.tagName === 'title' && (child.staticText === undefined || !!child.staticText.trim()),
    )
  )
    return [];
  return [
    finding(
      document,
      element,
      'a11y-svg-image-missing-name',
      'This SVG is exposed as an image but has no accessible name. Add a meaningful title or ARIA label.',
    ),
  ];
};

function idRefTokens(value: string): string[] {
  // HTML space-separated tokens recognize only ASCII whitespace.
  return [...new Set(value.split(/[\t\n\f\r ]+/).filter(Boolean))];
}

const invalidIdReference: ElementRule = (element, { document, documentIds }) => {
  if (!documentIds) return [];
  const names =
    element.tagName === 'label'
      ? ['for', 'aria-labelledby', 'aria-describedby']
      : ['aria-labelledby', 'aria-describedby'];
  return names.flatMap((name) => {
    const attribute = attributeNamed(element, name);
    if (attribute?.value.kind !== 'static' || possibleCharacterReference.test(attribute.value.text)) return [];
    const tokens = name === 'for' ? [attribute.value.text].filter(Boolean) : idRefTokens(attribute.value.text);
    return tokens.flatMap((token) => {
      const targets = documentIds.get(token) ?? [];
      if (targets.length === 1 || (name === 'for' && targets.length === 0)) return [];
      const description = targets.length ? 'matches multiple IDs' : 'has no matching ID';
      return [
        {
          ...finding(
            document,
            attribute,
            'a11y-invalid-id-reference',
            `${name} refers to "${token}", which ${description} in this document.`,
          ),
          ...(targets.length > 0 && {
            related: targets.map(({ line, column }) => ({ file: document.file, line, column })),
          }),
        },
      ];
    });
  });
};

function indexCompleteDocumentIds(
  document: MarkupDocument,
  includesOtherTemplates: boolean,
): ReadonlyMap<string, readonly MarkupElement[]> | undefined {
  const [html] = document.roots;
  if (
    includesOtherTemplates ||
    document.roots.length !== 1 ||
    html.tagName !== 'html' ||
    !html.children.some((child) => child.tagName === 'body')
  )
    return;
  const ids = new Map<string, MarkupElement[]>();
  for (const element of walkElements(document.roots)) {
    const attribute = attributeNamed(element, 'id');
    if (isUncertainMarkup(element) || element.tagName === 'script' || attribute?.value.kind === 'dynamic') return;
    const id = attribute?.value.text;
    if (!id) continue;
    if (possibleCharacterReference.test(id)) return;
    const targets = ids.get(id);
    if (targets) targets.push(element);
    else ids.set(id, [element]);
  }
  return ids;
}

const elementRules: readonly ElementRule[] = [
  imgMissingAlt,
  buttonMissingType,
  clickableNonInteractive,
  invalidAria,
  invalidIdReference,
  svgImageMissingName,
  missingFormLabel,
  htmlMissingLang,
  iframeMissingTitle,
  ariaHiddenFocus,
  positiveTabindex,
  viewportZoomDisabled,
  linkTextNotDescriptive,
  mediaAutoplay,
  inputMissingAutocomplete,
];

// `context.ancestors` is this same stack, so one array serves every element instead of a copy per element.
function checkElement(element: MarkupElement, context: RuleContext, stack: MarkupElement[], findings: Finding[]): void {
  for (const rule of elementRules) findings.push(...rule(element, context));
  stack.push(element);
  for (const child of element.children) checkElement(child, context, stack, findings);
  stack.pop();
}

function includesOtherTemplates(document: MarkupDocument): boolean {
  return plainHtmlFile.test(document.file) && serverTemplateMarker.test(document.text);
}

type HeadingLevel = number | 'unknown' | undefined;

// An element with `role="heading"` is a heading at its `aria-level`. A computed role or level could make a heading of
// any level, and a native heading with another role is not a heading at all.
function headingLevel(element: MarkupElement): HeadingLevel {
  const role = attributeNamed(element, 'role');
  if (role?.value.kind === 'dynamic') return 'unknown';
  if (!role) return Number(headingTag.exec(element.tagName)?.[1]) || undefined;
  if (role.value.text.trim().toLowerCase().split(/\s+/)[0] !== 'heading') return undefined;
  const level = attributeNamed(element, 'aria-level');
  const levelText = level?.value.kind === 'static' ? level.value.text.trim() : undefined;
  return levelText !== undefined && headingAriaLevel.test(levelText) ? Number(levelText) : 'unknown';
}

function describeHeading(element: MarkupElement): string {
  return headingTag.test(element.tagName) ? `<${element.tagName}>` : `<${element.tagName} role="heading">`;
}

function skippedLevelFinding(document: MarkupDocument, element: MarkupElement, previousLevel: number): Finding {
  return finding(
    document,
    element,
    'a11y-heading-level-skipped',
    `${describeHeading(element)} follows a level ${previousLevel} heading and skips a level, so the outline screen reader users navigate by has a gap. Use level ${previousLevel + 1} and style it as needed.`,
  );
}

interface HeadingWalk {
  document: MarkupDocument;
  findings: Finding[];
  previousLevel: number | undefined;
}

// A heading that may not render, or that sits beside its exclusive alternative, cannot be compared with its neighbours,
// so tracking starts over at it.
function trackHeading(
  walk: HeadingWalk,
  element: MarkupElement,
  level: number | 'unknown',
  isUncertain: boolean,
): void {
  if (level === 'unknown' || isUncertain) {
    walk.previousLevel = undefined;
    return;
  }
  if (walk.previousLevel !== undefined && level > walk.previousLevel + 1) {
    walk.findings.push(skippedLevelFinding(walk.document, element, walk.previousLevel));
  }
  walk.previousLevel = level;
}

// A certainly hidden element and everything in it are outside the outline, so they are skipped altogether.
function walkHeadings(walk: HeadingWalk, element: MarkupElement, isUncertain: boolean): void {
  // Components decide whether to render their children. A spread can change an element's role or hide its subtree.
  if (!element.isIntrinsic || element.hasSpreadAttributes) {
    walk.previousLevel = undefined;
    return;
  }
  if (isCertainlyHidden(element)) return;
  const isUncertainHere = isUncertain || element.isConditional === true || isPossiblyHidden(element);
  const level = headingLevel(element);
  if (level !== undefined) trackHeading(walk, element, level, isUncertainHere);
  for (const child of element.children) walkHeadings(walk, child, isUncertainHere);
}

// Each root is its own page or component; headings in different roots are not ordered against each other.
function skippedHeadingFindings(document: MarkupDocument, root: MarkupElement): Finding[] {
  const walk: HeadingWalk = { document, findings: [], previousLevel: undefined };
  walkHeadings(walk, root, false);
  return walk.findings;
}

function checkMarkup(document: MarkupDocument): Finding[] {
  const stack: MarkupElement[] = [];
  const hasIncludedTemplates = includesOtherTemplates(document);
  const context: RuleContext = {
    document,
    ancestors: stack,
    ...formAndLabelTargets(document),
    includesOtherTemplates: hasIncludedTemplates,
    documentIds: plainHtmlFile.test(document.file)
      ? indexCompleteDocumentIds(document, hasIncludedTemplates)
      : undefined,
  };
  const findings: Finding[] = [];
  for (const root of document.roots) checkElement(root, context, stack, findings);
  if (!context.includesOtherTemplates && !exclusiveBranchMarker.test(document.text)) {
    for (const root of document.roots) findings.push(...skippedHeadingFindings(document, root));
  }
  return findings;
}

export { checkMarkup };
